"""Trial: a few original voices for Awa, the same words each time."""
import json, os, subprocess, time
import numpy as np, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel
OUT = 'voice/out'; os.makedirs(OUT, exist_ok=True)
FR = "Bonjour, je suis Awa, votre guide dans l’application. Dites où vous allez, choisissez une voiture ou une moto, et voyez le prix avant de réserver. Vérifiez la plaque, puis donnez votre code au chauffeur."
EN = "Hello, I am Awa, your app guide. Say where you go, choose a car or a moto, and see the price before you book. Check the plate, then give your PIN to the driver."
VOICES = {
  'A-chaleureuse': "A warm, friendly Black African woman around 30, from Cameroon, medium-low natural voice with a slight smile. She speaks relaxed and conversational, as to a friend, with natural breaths, varied intonation and small pauses. Not an announcer.",
  'B-energique': "A lively, cheerful young West African woman around 25, bright clear voice, enthusiastic but natural, conversational rhythm, smiling, expressive intonation, like a helpful friend showing you an app on her phone.",
  'C-posee': "A calm, reassuring African woman around 40, soft rich low voice, unhurried and caring, natural pauses and breaths, like a kind older sister explaining something simply.",
}
torch.set_num_threads(os.cpu_count())
def save(name, w, sr):
    w = np.asarray(w, dtype=np.float32); sf.write('/tmp/x.wav', w, sr)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/x.wav','-af','silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-17:TP=-1.5','-ar','24000','-ac','1','-b:a','64k',f'{OUT}/{name}.mp3'], check=True)
    return len(w)/sr
m = Qwen3TTSModel.from_pretrained('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign', device_map='cpu', dtype=torch.float32, attn_implementation='sdpa')
report = {}
for name, how in VOICES.items():
    for lang, L, text in (('fr','French',FR),('en','English',EN)):
        torch.manual_seed(7); t = time.time()
        w, sr = m.generate_voice_design(text=text, language=L, instruct=how)
        report[f'{name}-{lang}'] = {'audio_s': round(save(f'{name}-{lang}', w[0], sr),1), 'took_s': round(time.time()-t)}
        print(name, lang, report[f'{name}-{lang}'], flush=True)
del m
from faster_whisper import WhisperModel
a = WhisperModel('small', device='cpu', compute_type='int8')
for k in report:
    seg, _ = a.transcribe(f'{OUT}/{k}.mp3', language=k[-2:])
    report[k]['heard'] = ' '.join(s.text.strip() for s in seg); print(k, report[k]['heard'], flush=True)
json.dump(report, open(f'{OUT}/report.json','w'), ensure_ascii=False, indent=1)
