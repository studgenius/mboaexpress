"""Records Awa: an original voice (made from a description, no real person's voice),
then the same voice for every sentence. Each recording is listened to by a speech
recogniser and made again when words are missing. Usage: record.py <lang> <part> <parts>"""
import difflib, json, os, re, subprocess, sys, unicodedata
import numpy as np, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel
from faster_whisper import WhisperModel
lang, part, parts = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
L = {'fr': 'French', 'en': 'English'}[lang]
HOW = "A warm, friendly Black African woman around 30, from Cameroon, medium-low natural voice with a slight smile. She speaks relaxed and conversational, as to a friend, with natural breaths, varied intonation and small pauses. Not an announcer."
REF = {'fr': "Bonjour, je suis Awa, votre guide dans l’application. Dites où vous allez, choisissez une voiture ou une moto, et voyez le prix avant de réserver. Vérifiez la plaque, puis donnez votre code au chauffeur.",
       'en': "Hello, I am Awa, your app guide. Say where you go, choose a car or a moto, and see the price before you book. Check the plate, then give your PIN to the driver."}[lang]
SAY = {'fr': [('4 chiffres', 'quatre chiffres'), ('15 minutes', 'quinze minutes'), (' : ', ', ')], 'en': [('4-digit', 'four digit'), ('15 minutes', 'fifteen minutes'), ('&', 'and')]}[lang]
def norm(s):
    s = s.lower().replace('4', ' quatre ' if lang == 'fr' else ' four ').replace('15', ' quinze ' if lang == 'fr' else ' fifteen ')
    s = unicodedata.normalize('NFD', s); s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return re.findall(r'[a-z]+', s)
torch.set_num_threads(os.cpu_count())
kw = dict(device_map='cpu', dtype=torch.float32, attn_implementation='sdpa')
d = Qwen3TTSModel.from_pretrained('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign', **kw)
torch.manual_seed(7); ref, sr = d.generate_voice_design(text=REF, language=L, instruct=HOW); ref = ref[0]; del d
m = Qwen3TTSModel.from_pretrained('Qwen/Qwen3-TTS-12Hz-1.7B-Base', **kw)
prompt = m.create_voice_clone_prompt(ref_audio=(ref, sr), ref_text=REF)
ear = WhisperModel('small', device='cpu', compute_type='int8')
out = f'voice/out/{lang}'; os.makedirs(out, exist_ok=True); report = []
for n, x in enumerate([x for x in json.load(open('voice/lines.json')) if x['lang'] == lang]):
    if n % parts != part: continue
    text = x['text']
    for a, b in SAY: text = text.replace(a, b)
    best = None
    for seed in (11, 23, 42, 77):
        torch.manual_seed(seed)
        w, sr = m.generate_voice_clone(text=text, language=L, voice_clone_prompt=prompt)
        w = np.asarray(w[0], dtype=np.float32); sf.write('/tmp/x.wav', w, sr)
        subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/x.wav','-ar','16000','-ac','1','/tmp/y.wav'], check=True)
        heard = ' '.join(s.text.strip() for s in ear.transcribe(sf.read('/tmp/y.wav', dtype='float32')[0], language=lang)[0])
        a, b = norm(text), norm(heard); score = difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()
        pace = len(w) / sr / max(1, len(a))
        if not .22 < pace < .75: score -= .2
        print(x['id'], seed, round(score, 2), round(len(w)/sr, 1), heard, flush=True)
        if best is None or score > best[0]: best = (score, w, heard, seed)
        if score >= .93: break
    score, w, heard, seed = best; sf.write('/tmp/x.wav', w, sr)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/x.wav','-af','silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-17:TP=-1.5,apad=pad_dur=0.15','-ar','24000','-ac','1','-b:a','56k','-map_metadata','-1',f'{out}/{x["id"]}.mp3'], check=True)
    report.append({**x, 'score': round(score, 2), 'heard': heard, 'seconds': round(len(w)/sr, 1), 'seed': seed})
    json.dump(report, open(f'{out}/report-{part}.json', 'w'), ensure_ascii=False, indent=1)
