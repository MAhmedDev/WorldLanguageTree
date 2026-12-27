"""
pnpm narrate  (runs: uv run --python 3.12 --with kokoro-onnx --with soundfile python scripts/narrate.py)

Renders the Story of Language narration to audio with a local neural voice
(Kokoro-82M via kokoro-onnx, Apache-2.0). No text leaves the machine.

- Model files are downloaded once into .cache/kokoro/ (git-ignored).
- Clips go to public/audio/narration/<clip>.mp3 with manifest.json mapping
  clip id -> { file, hash }. The hash covers the exact spoken text, so the app
  only plays a clip that matches the current (verified) narration, and
  re-running regenerates only clips whose text changed.
"""
import hashlib, json, os, re, subprocess, sys, tempfile, unicodedata, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, ".cache", "kokoro")
OUT = os.path.join(ROOT, "public", "audio", "narration")
STORY = os.path.join(ROOT, "data", "story", "story-of-language.json")
VOICE, LANG = "bm_george", "en-gb"
# bump when the spoken-form rules change in ways the spoken text alone doesn't capture
RULES_VERSION = 3
MODEL_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"


def ensure_model():
    os.makedirs(CACHE, exist_ok=True)
    for f in ("kokoro-v1.0.onnx", "voices-v1.0.bin"):
        p = os.path.join(CACHE, f)
        if not os.path.exists(p):
            print("downloading", f)
            urllib.request.urlretrieve(MODEL_URL + f, p)
    return os.path.join(CACHE, "kokoro-v1.0.onnx"), os.path.join(CACHE, "voices-v1.0.bin")


# Hand-tuned spoken forms (checked against the voice's phonemes). Display text is never changed.
LEXICON = {
    "Aṣṭādhyāyī": "Ashtadhyayi",
    "Pāṇini": "Panini",
    "Meroë": "Meroe",
}


def speakable(text: str) -> str:
    """Spoken form only: the displayed, verified text is never changed.

    Notes from testing the voice's phonemes:
    - plain "BCE"/"CE" read smoothly ("bee-see-ee"); "B.C.E." made it pause after every letter
    - letters with diacritics below (ṇ ṣ ṭ) get spelled out as symbol names, so fold them to ASCII
    """
    t = text
    for word, spoken in LEXICON.items():
        t = t.replace(word, spoken)
    t = re.sub(r"\bc\.\s*(?=\d)", "circa ", t)
    t = re.sub(r"(\d)\s*[–-]\s*(\d)", r"\1 to \2", t)
    t = t.replace("–", ", ").replace("—", ", ")
    t = t.replace("ʻ", "").replace("ʼ", "'").replace("’", "'")
    # fold remaining accented letters to their base letter (Göktürks -> Gokturks, Sahagún -> Sahagun)
    t = unicodedata.normalize("NFKD", t)
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    return unicodedata.normalize("NFC", t)


# phoneme fragments that mean the voice is spelling out a symbol instead of saying a word
SPELLED_OUT = ("lˌɛtəw", "lˈɛtəw", "mˈakɹˌɒn", "mˈakɹɒn")  # "letter one…", "…macron": a symbol being spelled out


def check_pronunciation(k, cid: str, spoken: str):
    ph = k.tokenizer.phonemize(spoken, LANG)
    bad = [f for f in SPELLED_OUT if f in ph]
    if bad:
        raise SystemExit(f"pronunciation guard: clip {cid} would spell out a symbol ({bad}).\n  spoken: {spoken}\n  phonemes: {ph}\n  add a LEXICON entry for the word.")


def sentences(spoken: str) -> list[str]:
    """Split at sentence ends, but not after an initial ("G. Buhler")."""
    return [s for s in re.split(r"(?<=[.!?])(?<!\b[A-Z]\.)\s+(?=[A-Z\"'0-9])", spoken) if s.strip()]


def directions(spoken: str, titled: bool) -> list[tuple[str, float, float]]:
    """How a storyteller would pace it: (sentence, speed, seconds of silence after).

    A title is announced and left to hang. Short sentences land slowly and are given room,
    long ones are allowed to flow, and the last one settles before the page turns.
    """
    parts = sentences(spoken)
    out = []
    for i, part in enumerate(parts):
        words = len(part.split())
        if titled and i == 0:
            out.append((part, 0.80, 1.15))
        elif i == len(parts) - 1:
            out.append((part, 0.84, 1.0))
        elif words <= 9:
            out.append((part, 0.86, 0.80))
        else:
            out.append((part, 0.93 if words >= 20 else 0.90, 0.62))
    return out


def tell(k, spoken: str, titled: bool):
    import numpy as np

    pieces, sr = [], 24000
    for part, speed, rest in directions(spoken, titled):
        samples, sr = k.create(part, voice=VOICE, speed=speed, lang=LANG)
        loud = np.where(np.abs(samples) > 0.006)[0]
        # the voice pads each take unevenly: trim it so the written rests are the real ones
        if len(loud):
            samples = samples[max(0, loud[0] - int(0.02 * sr)) : loud[-1] + int(0.06 * sr)]
        pieces += [samples, np.zeros(int(rest * sr), dtype=np.float32)]
    return np.concatenate(pieces), sr


def clips(story):
    """Must match clip ids used by src/story/StoryMode.tsx (narrationClip)."""
    for ch in story["chapters"]:
        for i, p in enumerate(ch["intro"]):
            text = (f'{ch["title"]}. ' if i == 0 else "") + p["text"]
            yield f'{ch["id"]}-intro-{i}', text, i == 0
        for b in ch["beats"]:
            yield f'{ch["id"]}-beat-{b["id"]}', f'{b["title"]}. {b["text"]}', True


def main():
    import soundfile as sf
    from kokoro_onnx import Kokoro

    model, voices = ensure_model()
    k = Kokoro(model, voices)
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
    story = json.load(open(STORY))
    wanted = {}
    made = 0
    for cid, text, titled in clips(story):
        spoken = speakable(text)
        # the hash covers the spoken form, so pronunciation fixes re-render the affected clips
        h = hashlib.sha256(f"{VOICE}|r{RULES_VERSION}|{spoken}".encode()).hexdigest()[:16]
        # `text` lets the app play a clip only when it matches the current verified narration
        wanted[cid] = {"file": f"{cid}.mp3", "hash": h, "text": text}
        if manifest.get(cid, {}).get("hash") == h and os.path.exists(os.path.join(OUT, f"{cid}.mp3")):
            continue
        check_pronunciation(k, cid, spoken)
        samples, sr = tell(k, spoken, titled)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            sf.write(tmp.name, samples, sr)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", tmp.name, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", os.path.join(OUT, f"{cid}.mp3")], check=True)
        os.unlink(tmp.name)
        made += 1
        print(f"  {cid}  {len(samples)/sr:.1f}s")
    for cid in set(manifest) - set(wanted):
        try:
            os.unlink(os.path.join(OUT, manifest[cid]["file"]))
        except FileNotFoundError:
            pass
    json.dump(wanted, open(manifest_path, "w"), indent=1, sort_keys=True, ensure_ascii=False)
    print(f"{made} clips rendered, {len(wanted)} total -> public/audio/narration/")


if __name__ == "__main__":
    sys.exit(main())
