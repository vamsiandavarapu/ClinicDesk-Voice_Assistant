# Clinic Desk

Clinic Desk is my Round 1 voice appointment assistant. A caller can ask about a doctor's availability, book a slot, or cancel an appointment from the browser. The assistant uses the spoken phone number to look up a booking. The dashboard shows the transcript, available slots, and confirmed changes.

The stack is **Next.js, WebRTC, FastAPI, Pipecat, ElevenLabs, Groq, and SQLite**. The voice pipeline runs in Python. It uses ElevenLabs **Scribe v2 Realtime** for speech-to-text and **Flash v2.5** for text-to-speech. **Groq** hosts the language model. Set the exact model ID with `GROQ_MODEL`. The example configuration uses `openai/gpt-oss-20b`, a [tool-capable Groq option](https://console.groq.com/docs/tool-use/overview). Use the same model ID in your demo and submission.

## Run locally

Use Node.js 22 or 24, Python 3.11 or 3.12, and [uv](https://docs.astral.sh/uv/getting-started/installation/). Get a Groq API key, an ElevenLabs API key with speech access, and the ElevenLabs voice ID you want to use.

From the repository root, create your local environment file.

```bash
cp backend/.env.example backend/.env
```

On Windows PowerShell, use `Copy-Item backend/.env.example backend/.env` instead. Fill in the three blank values in `backend/.env`. Keep the example Groq model or select a tool-capable model available to your account.

```bash
cd frontend
npm ci
npm run build
cd ../backend
uv run --no-project --with-requirements requirements.txt python -m uvicorn server:app --host 127.0.0.1 --port 7860
```

Or, using a standard Python virtual environment (`venv`) and `requirements.txt`:

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn server:app --host 127.0.0.1 --port 7860
```

Open [127.0.0.1:7860](http://127.0.0.1:7860), click **Start call**, and allow microphone access. FastAPI serves the static Next.js build from `frontend/out` and handles the voice connection. Build the frontend before starting the server. If the current day's slots are over, pick tomorrow. The database seeds eight mock doctors and their seven-day schedules in India Standard Time. Starting the app again adds missing slots and preserves existing bookings. Use a fictional phone number when demonstrating the app.

If Pipecat reports that the NLTK sentence tokenizer data is missing, run `uv run --no-project --with-requirements requirements.txt python -m nltk.downloader punkt_tab` from `backend`, then restart the server.

## Architecture

| Layer | Responsibility |
| --- | --- |
| Next.js browser app | Streams the microphone, plays the agent’s reply, and shows the clinic schedule and live transcript. |
| FastAPI | Serves the built frontend, handles WebRTC signaling at `/api/offer`, and returns schedule data at `/api/schedule`. |
| Pipecat | Runs the call pipeline. Silero voice activity detection helps identify when the caller starts and stops speaking. |
| ElevenLabs and Groq | Scribe transcribes audio, the Groq-hosted model selects tools and composes replies, and Flash turns replies into speech. |
| Python tools and SQLite | Validate availability and confirmation, then save or cancel appointments. |

### Voice path

```mermaid
flowchart TD
    B["Browser microphone"]
    W["Pipecat WebRTC input"]
    S["ElevenLabs Scribe transcription"]
    A["Pipecat turn aggregator and Silero VAD"]
    L["Groq-hosted LLM"]
    T["ElevenLabs Flash speech synthesis"]
    O["Browser speaker via WebRTC"]
    B --> W --> S --> A --> L --> T --> O
    W -->|Audio frames for turn detection| A
```

When the model requests a scheduling operation, it calls a registered Python tool with structured arguments. Python returns the validated result to the model. After a successful booking or cancellation, Pipecat sends an RTVI message to the browser so it can refresh the selected date.

### How a booking reaches the dashboard

```mermaid
sequenceDiagram
    participant C as Caller
    participant A as Agent
    participant H as Python tools and FastAPI
    participant D as SQLite
    participant U as Dashboard
    C->>A: Give a phone number and request a slot
    A->>H: Check doctor availability
    H->>D: Read open slots
    D-->>H: Matching slots
    H-->>A: Offer times
    C->>A: Pick a time
    A->>H: Prepare booking
    H-->>A: Phone, doctor, date and time
    A-->>C: Read back the details and ask for approval
    C->>A: Confirm
    A->>H: Confirm prepared booking
    H->>D: Recheck and commit
    H-->>U: Appointment changed
    U->>H: GET schedule for the selected date
    H->>D: Read current slots and appointments
    H-->>U: Updated schedule
```

The three required tools are `check_doctor_availability`, `book_appointment`, and `cancel_appointment`. Availability filters by doctor or specialty and date. Booking uses a slot returned during the call. Cancellation looks up the upcoming appointment by the spoken number and follows the same readback and confirmation steps. The database enforces one booking per slot and one appointment per phone number. Cancellation releases its slot.

## What changed during testing

| What happened | What I changed |
| --- | --- |
| The model heard some phone numbers correctly and still asked for them again. | Python extracts digits from the caller transcript, handles separated digits and common spoken digits, and retains a valid number for the call. It can ask for the missing part of a partial number. |
| Callers used natural approval phrases or corrected the details after a readback. | The tools separate preparation from the write. The server binds the confirmation to the prepared appointment and checks the actual conversation. A short clear approval after the exact readback can skip a second model call. |
| Pauses and background speech interrupted turns. | I enabled Silero VAD and made the silence threshold configurable. The browser requests echo cancellation and noise suppression when supported. Shorter silence settings speed up replies but can cut across pauses between digits. |
| The first turn felt slow and the booking result was easy to miss. | The pipeline sends the greeting directly to TTS when the browser is ready. The call panel plots measured audio levels, shows a booking card after the write, and highlights the updated schedule. |

I used AI tools while iterating on the implementation and debugging voice and UI behavior. The specific parts I can walk through are the phone parser, the prepare/confirm boundary, and how a successful SQLite write reaches the dashboard.

## Mock clinic roster

| Doctor | Specialty | Daily times in IST |
| --- | --- | --- |
| Dr Rao | General Physician | 9:15 am, 11:45 am, 3:00 pm, 4:30 pm |
| Dr Shah | Dermatologist | 9:15 am, 10:30 am, 11:45 am, 3:00 pm, 5:15 pm |
| Dr Mehta | Cardiologist | 9:15 am, 11:45 am, 2:15 pm, 3:00 pm, 4:45 pm |
| Dr Iyer | Pediatrician | 9:00 am, 10:45 am, 1:30 pm, 4:00 pm |
| Dr Reddy | Orthopedic Surgeon | 10:00 am, 12:30 pm, 2:45 pm, 5:30 pm |
| Dr Nair | ENT Specialist | 9:45 am, 11:15 am, 2:00 pm, 4:15 pm |
| Dr Patel | Ophthalmologist | 10:15 am, 12:00 pm, 3:30 pm, 5:00 pm |
| Dr Sen | Gynecologist | 9:30 am, 11:30 am, 2:30 pm, 4:45 pm |

Try “What appointments does the eye doctor have tomorrow?” or “Is an ENT specialist available in the afternoon?” If the caller gives no date, the tool returns the first day with available slots.

## Code map

| Path | Responsibility |
| --- | --- |
| `backend/server.py` | FastAPI routes, WebRTC signaling, and dashboard hosting |
| `backend/bot.py` | Pipecat setup, model tools, readback, and confirmation |
| `backend/phone_capture.py` | Extracts and repairs the spoken phone number |
| `backend/database.py` | Seeds doctors and slots, checks availability, writes appointments |
| `backend/dashboard.py` | Schedule endpoint with masked phone numbers |
| `frontend/app/page.jsx` | Schedule, call activity, and browser transport |
| `frontend/app/call-phone.jsx` and `call-audio.js` | Call UI, transcript, and Web Audio levels |

Call activity shows the latest call in the current browser session. The current demo accepts English speech and ten-digit local numbers. Phone numbers identify bookings for this assignment. For a real clinic deployment I would revisit identity verification, transcript retention, and how the application handles personal information.

The [demo and submission notes](SUBMISSION.md) include a short recording script and a form-ready pipeline description.
