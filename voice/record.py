"""Trial 2: the calm voice (C), with the French of Cameroon."""
import json, os, re, subprocess, sys
import numpy as np, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel
part = int(sys.argv[2])
if sys.argv[1] == 'en': sys.exit(0)
OUT = 'voice/out/trial'; os.makedirs(OUT, exist_ok=True)
FR = "Bonjour, je suis Awa, votre guide dans l’application. Dites où vous allez, choisissez une voiture ou une moto, et voyez le prix avant de réserver. Vérifiez la plaque, puis donnez votre code au chauffeur."
BASE = "A calm, reassuring Black African woman around 40, soft rich low voice, unhurried and caring, with natural pauses and breaths, like a kind older sister explaining something simply. "
V = {
 'C1': BASE + "She is Cameroonian, from Douala, and speaks French with a clear Cameroonian accent: rolled r, open vowels, every syllable pronounced evenly, sing-song Central African intonation. Not a Parisian accent.",
 'C2': "Une femme camerounaise de Douala, environ 40 ans, voix grave, douce, chaleureuse et posée. Accent camerounais bien marqué en français : r roulés, voyelles ouvertes, syllabes détachées, mélodie d’Afrique centrale. Elle parle comme une grande sœur bienveillante, avec un léger sourire. Aucun accent parisien.",
 'C3': BASE + "Strong West and Central African French accent, tapped r, full final syllables, rhythmic syllable-timed delivery with rising and falling tones influenced by Bantu languages such as Duala and Ewondo. Warm smile in the voice.",
 'C4': "A Cameroonian market mother around 45 with a deep, velvety, resonant voice, calm and dignified. Marked African accent in French, rolled r, slow musical rhythm, generous and protective tone, natural and conversational.",
}
torch.set_num_threads(os.cpu_count())
m = Qwen3TTSModel.from_pretrained('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign', device_map='cpu', dtype=torch.float32, attn_implementation='sdpa')
from faster_whisper import WhisperModel
ear = WhisperModel('small', device='cpu', compute_type='int8')
name = list(V)[part]; rep = []
for seed in (7, 19, 31):
    torch.manual_seed(seed); w, sr = m.generate_voice_design(text=FR, language='French', instruct=V[name]); w = np.asarray(w[0], dtype=np.float32)
    f = f'{OUT}/{name}-{seed}'; sf.write('/tmp/x.wav', w, sr); sf.write(f + '.flac', w, sr)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/x.wav','-ar','16000','-ac','1','/tmp/y.wav'], check=True)
    heard = ' '.join(s.text.strip() for s in ear.transcribe(sf.read('/tmp/y.wav', dtype='float32')[0], language='fr')[0])
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i','/tmp/x.wav','-af','loudnorm=I=-17:TP=-1.5','-ar','24000','-ac','1','-b:a','64k',f + '.mp3'], check=True)
    rep.append([name, seed, round(len(w)/sr, 1), heard]); print(rep[-1], flush=True)
json.dump(rep, open(f'{OUT}/{name}.json', 'w'), ensure_ascii=False, indent=1)
