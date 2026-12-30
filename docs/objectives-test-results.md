# Objectives: how each one was tested

Measured on 29-30 December 2026 on one MacBook Pro (10 processor cores given to Docker, 24 GB of memory).
"Tested" means it ran and was checked; "measured" means there is a number to compare with the target.

| Objective | Result | Evidence |
|---|---|---|
| OBJ-01 Accounts and projects | Met | Automatic tests; signed up and in on a clean copy |
| OBJ-02 Key moments, 80% precision | Built, not measured | Needs people to judge: see below |
| OBJ-03 60-second highlight within 10 minutes | Met | A 10-minute English talk: 164 seconds from upload to 8 highlights of 49 to 63 seconds |
| OBJ-04 Background removal, 90% of frames | Built, below target on photos | 60 hand-labelled full-body photos: average overlap 0.91, and 70% of photos reach 0.90. Video is not measured |
| OBJ-05 Speech and music separation | Met | 6 speech clips mixed with music: speech 8 to 15 dB cleaner |
| OBJ-06 Captions, word error 20% or less | Met for English only | FLEURS test set, see below |
| OBJ-07 Dubbing between the four languages | Partly: every tested pair completes, but only dubs from Urdu and English are usable | 7 of the 12 pairs, see below |
| OBJ-08 Lip sync within 200 ms | About 27 ms on one video | Wav2Lip only; MuseTalk is not measured |
| OBJ-09 Four picture shapes | Met | 2:3 exported and checked; tried in the editor |
| OBJ-10 Trim, split and filters | Met | Automatic tests; tried in the editor; export checked |
| OBJ-11 MP4, MOV, AVI, MKV, WebM | Met | One export of each decoded with no errors |
| OBJ-12 Publish to YouTube, Instagram, TikTok | Built, not tried on the real sites | Tested with stand-ins; needs developer accounts |
| OBJ-13 Production time cut by 50% | Not measured | Needs people: see below |
| OBJ-14 Landing page | Met | Live |

## OBJ-06: captions

Word error rate on Google's FLEURS test recordings (read sentences). Lower is better; the target is 20%.

| Language | Clips | Words | Word error | Letter error |
|---|---|---|---|---|
| English | 25 | 540 | 5.9% | 2.7% |
| Urdu | 25 | 728 | 20.2% | 7.7% |
| Punjabi (Gurmukhi) | 40 | 1,013 | 28.5% | 8.8% |
| Pashto | 40 | 1,036 | 39.4% | 14.8% |

English and Urdu use Whisper. Whisper got 94.7% of Punjabi words wrong (9 clips) and 92.6% of Pashto
(8 clips), so those two now use Meta's Omnilingual ASR 1B. It cut the errors to less than half, but both
languages still miss the target. Next step: fine-tune a model on Punjabi and Pashto recordings.

Notes: these are clean, read sentences, so everyday speech will score lower. Urdu is 0.2 points above
the target, which is within chance for 25 clips. No model was fine-tuned for these results.

## OBJ-07: dubbing pairs

Real dubs through the live site, with the Wav2Lip mouth. Speech ended before the video did in the six
pairs whose end time was recorded on the final version.

| From | To | Result |
|---|---|---|
| Urdu | English | Every sentence there |
| Urdu | Pashto | Every sentence there; read by an Urdu voice, so the accent is approximate |
| Urdu | Punjabi | Every sentence there; "views" was translated as "thoughts" |
| English | Urdu | Every sentence there; the second sentence is worded wrongly |
| Punjabi | English | First sentence right, the rest mostly wrong |
| Punjabi | Urdu | First sentence mostly right, the rest wrong |
| Pashto | English | Meaning mostly lost |

Not tested: English to Pashto and Punjabi, Pashto to Urdu and Punjabi, Punjabi to Pashto. The Punjabi
and Pashto sources were unrelated read sentences, which are harder than a normal talk. Automatic
detection took the Punjabi speech for Hindi, so the upload window lets people choose the language spoken.
No fluent speaker has checked the Pashto or Punjabi.

## OBJ-02: measuring key moments

1. Take 5 videos the platform has not been tuned on, 5 to 20 minutes long.
2. Run Clipper on each and note the start and end of its top 5 clips.
3. Ask 3 people, separately, "Would you post this clip on its own?" (yes or no). Don't show them the scores.
4. A clip counts as correct when at least 2 of 3 say yes.
5. Precision = correct clips / all clips. The target is 20 of 25.

## OBJ-13: measuring the time saved

1. Choose 3 videos and write down the finished result wanted (for example: one 60-second captioned 9:16 clip).
2. The same person makes each one twice: once in their usual editor, once in CreatorSync. Swap which comes first.
3. Time only the hands-on work, and separately the total including waiting.
4. Time saved = (usual - CreatorSync) / usual. The target is 50%.
