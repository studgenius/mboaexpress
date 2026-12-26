# Awa's voice

The tour's sentences are recorded once and shipped with the app (`web/public/voice`).
Nothing is sent to a voice service when a customer listens, and it costs nothing per use.

- Voice: original, made from a written description with Qwen3-TTS (Apache-2.0). It copies no real person.
- To record again after changing a sentence of the tour: `npx tsx voice/lines.ts`, copy
  `voice/lines.json` to the `voice-lab` branch and push it. GitHub makes the files, checks every
  word with a speech recogniser and keeps them on that branch, in `voice/out`.
- A sentence without a recording stays silent; its words are always on the screen.
- Two guides: Awa (`awa.flac`, voice C2, files in `web/public/voice`) and Bato (`bato.flac`, voice 4b, files in
  `web/public/voice/bato`). `record.py` makes one voice at a time: change the reference file, its sentence and the output folder.
