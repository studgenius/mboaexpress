"""Trial: Bato, the male guide, with the French of Cameroon."""
import json, os, re, subprocess, sys
import numpy as np, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel
part = int(sys.argv[2])
if sys.argv[1] == 'en': sys.exit(0)
OUT = 'voice/out/trial-bato2'; os.makedirs(OUT, exist_ok=True)
FR = "Bonjour, je suis Bato, votre guide dans l’application. Dites où vous allez, choisissez une voiture ou une moto, et voyez le prix avant de réserver. Vérifiez la plaque, puis donnez votre code au chauffeur."
V = {
 'D1': 'A friendly Cameroonian man around 35, warm velvety mid-low voice, natural and conversational, gentle smile in the voice. Patient and dignified. Very strong Cameroonian accent in French, as heard in Douala: strongly rolled and tapped r, wide open vowels, every syllable pronounced fully and evenly, final syllables lengthened, musical rising and falling tones of a Duala speaker. Nothing Parisian.',
 'D2': 'Un Camerounais de Douala d’environ 35 ans, voix chaude, veloutée, plutôt grave, naturelle et souriante. Accent camerounais très prononcé en français : r fortement roulés, voyelles bien ouvertes, chaque syllabe bien détachée, fins de phrases qui chantent, mélodie de la langue duala. Il parle comme un homme du quartier, patient et digne. Surtout pas d’accent français de France.',
 'D3': 'A friendly Cameroonian man around 35, warm velvety mid-low voice, natural and conversational, gentle smile in the voice. Patient and dignified. His mother tongue is Bassa and French is his second language: marked Bantu accent, tapped r, no liaison softness, tonal melody with high and low pitches on the syllables, steady drum-like rhythm, deep chest resonance. Clearly African, never European.',
 'D4': 'A friendly Cameroonian man around 35, warm velvety mid-low voice, natural and conversational, gentle smile in the voice. Patient and dignified. He speaks French the way radio hosts in Douala and Yaoundé do: a proud, clear, marked Central African accent, rolled r, round open vowels, generous rhythm, lively sing-song intonation, resonant low notes at the end of the sentences.',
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
