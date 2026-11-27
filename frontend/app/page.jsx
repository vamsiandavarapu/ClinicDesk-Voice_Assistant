"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, CircleCheck,
  Clock3, HeartPulse, History, Phone, Stethoscope, UsersRound,
} from "lucide-react";
import CallPhone from "./call-phone";
import { createCallAudio } from "./call-audio";

const time = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
});
const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-IN", {
  weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
});

function label(day) {
  return day ? dateLabel.format(new Date(day + "T00:00:00Z")) : "Clinic schedule";
}
function moveDay(day, offset) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function elapsed(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function ClinicClock() {
  const [clock, setClock] = useState("");
  useEffect(() => {
    const update = () => setClock(time.format(new Date()));
    update();
    const timer = setInterval(update, 15000);
    return () => clearInterval(timer);
  }, []);

  return <div className="clinic-clock" title="India Standard Time">
    <Clock3 size={18} aria-hidden="true" />
    <span><small>Clinic time</small><strong>{clock ? clock + " IST" : "IST"}</strong></span>
  </div>;
}

export default function Dashboard() {
  const [view, setView] = useState("schedule");
  const [day, setDay] = useState("");
  const [schedule, setSchedule] = useState(null);
  const [loading, setLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState("");
  const [filter, setFilter] = useState("all");
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [lastChange, setLastChange] = useState(null);
  const [status, setStatus] = useState("idle");
  const [callError, setCallError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [started, setStarted] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [turns, setTurns] = useState([]);
  const [interim, setInterim] = useState("");
  const [receipt, setReceipt] = useState(null);
  const client = useRef(null);
  const callId = useRef(0);
  const botNewTurn = useRef(true);
  const speaker = useRef(null);
  const request = useRef(null);
  const currentDay = useRef("");
  const phoneAudio = useRef(null);
  const [needsPlayback, setNeedsPlayback] = useState(false);

  const refresh = useCallback(async (date = "") => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setScheduleError("");
    try {
      const response = await fetch(date ? "/api/schedule?date=" + date : "/api/schedule", {
        signal: controller.signal, cache: "no-store",
      });
      if (!response.ok) throw new Error("Schedule unavailable");
      const data = await response.json();
      if (!controller.signal.aborted) {
        currentDay.current = data.date;
        setDay(data.date);
        setSchedule(data);
      }
    } catch {
      if (!controller.signal.aborted) setScheduleError("Couldn’t load the schedule.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    return () => request.current?.abort();
  }, [refresh]);
  useEffect(() => {
    if (!started || status !== "connected") return;
    const tick = () => setSeconds(Math.floor((Date.now() - started) / 1000));
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [started, status]);
  useEffect(() => () => {
    ++callId.current;
    phoneAudio.current?.close();
    client.current?.disconnect().catch(() => {});
  }, []);

  function selectDay(value) {
    currentDay.current = value;
    setDay(value);
    refresh(value);
  }

  function finishAudio() {
    phoneAudio.current?.finish();
    phoneAudio.current = null;
  }

  async function endCall() {
    ++callId.current;
    const active = client.current;
    client.current = null;
    finishAudio();
    setStatus("ended");
    setInterim("");
    setNeedsPlayback(false);
    if (speaker.current) speaker.current.srcObject = null;
    await active?.disconnect().catch(() => {});
    refresh(currentDay.current);
  }

  async function startCall() {
    const id = ++callId.current;
    const isCurrent = () => callId.current === id;
    phoneAudio.current = createCallAudio();
    setPhoneOpen(true);
    setStatus("connecting");
    setCallError("");
    setMuted(false);
    setSpeaking(false);
    setNeedsPlayback(false);
    setTurns([]);
    setInterim("");
    setReceipt(null);
    setSeconds(0);
    setStarted(null);
    let active;
    try {
      const [{ PipecatClient }, { SmallWebRTCTransport }] = await Promise.all([
        import("@pipecat-ai/client-js"),
        import("@pipecat-ai/small-webrtc-transport"),
      ]);
      if (!isCurrent()) return;
      active = new PipecatClient({
        transport: new SmallWebRTCTransport(),
        enableMic: true,
        enableCam: false,
        callbacks: {
          onBotReady: () => {
            if (!isCurrent()) return;
            phoneAudio.current?.stopRinging();
            setStarted(Date.now());
            setStatus("connected");
          },
          onDisconnected: () => {
            if (!isCurrent()) return;
            finishAudio();
            setNeedsPlayback(false);
            setStatus(status => status === "error" ? status : "ended");
            setInterim("");
            if (speaker.current) speaker.current.srcObject = null;
          },
          onTrackStarted: (track, participant) => {
            if (!isCurrent() || track.kind !== "audio") return;
            try {
              phoneAudio.current?.attach(track, participant?.local ? "caller" : "reception");
            } catch { /* The call can continue if audio metering is unavailable. */ }
            if (participant?.local) {
              track.applyConstraints({
                echoCancellation: { ideal: true },
                noiseSuppression: { ideal: true },
                autoGainControl: { ideal: false },
              }).catch(() => console.warn("Microphone processing preferences unavailable."));
              return;
            }
            if (!speaker.current) return;
            speaker.current.srcObject = new MediaStream([track]);
            speaker.current.play().catch(() => isCurrent() && setNeedsPlayback(true));
          },
          onTrackStopped: (track, participant) => {
            if (!isCurrent() || track.kind !== "audio") return;
            phoneAudio.current?.detach(track, participant?.local ? "caller" : "reception");
          },
          onUserTranscript: ({ text, final }) => {
            if (!isCurrent()) return;
            setInterim(final ? "" : text);
            if (final && text.trim()) setTurns(previous => [...previous, { role: "You", text }]);
          },
          onBotStartedSpeaking: () => {
            if (!isCurrent()) return;
            botNewTurn.current = true;
            setSpeaking(true);
          },
          onBotStoppedSpeaking: () => { if (isCurrent()) setSpeaking(false); },
          onBotOutput: ({ text, spoken }) => {
            if (!isCurrent() || !spoken || !text.trim()) return;
            const newTurn = botNewTurn.current;
            botNewTurn.current = false;
            setTurns(previous => {
              const last = previous.at(-1);
              if (newTurn || last?.role !== "Reception") return [...previous, { role: "Reception", text }];
              const gap = /^[,.;!?]/.test(text) ? "" : " ";
              return [...previous.slice(0, -1), { role: "Reception", text: last.text + gap + text.trimStart() }];
            });
          },
          onServerMessage: (data) => {
            if (!isCurrent() || data?.type !== "appointment_changed") return;
            setReceipt(data);
            setLastChange(data);
            refresh(currentDay.current);
          },
        },
      });
      botNewTurn.current = true;
      client.current = active;
      await active.connect({ webrtcUrl: new URL("/api/offer", window.location.origin).href });
    } catch (error) {
      if (!isCurrent()) return;
      setCallError(error?.name === "NotAllowedError"
        ? "Allow microphone access, then try again."
        : "Couldn’t connect to reception. Check the backend and microphone, then try again.");
      finishAudio();
      setStatus("error");
      client.current = null;
      await active?.disconnect().catch(() => {});
    }
  }

  function toggleMic() {
    client.current?.enableMic(muted);
    setMuted(!muted);
  }

  const doctors = schedule?.doctors ?? [];
  const slots = schedule?.availableSlots ?? [];
  const appointments = schedule?.appointments ?? [];
  const visible = doctors.filter(doctor => filter === "all" || String(doctor.id) === filter);
  const visibleAppointments = appointments.filter(item => filter === "all" || String(item.doctorId) === filter);
  const active = status === "connecting" || status === "connected";
  const openCall = active ? () => setPhoneOpen(true) : startCall;
  const receptionStatus = {
    idle: "Ready", connecting: "Connecting", connected: "On call", ended: "Call ended", error: "Call failed",
  }[status];

  const displayed = schedule?.date === day && !scheduleError;
  const openings = slots.filter(slot => filter === "all" || String(slot.doctorId) === filter);
  const weekStart = day ? moveDay(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7)) : "";
  const week = weekStart ? Array.from({ length: 7 }, (_, index) => moveDay(weekStart, index)) : [];
  const changedToday = displayed && lastChange?.clinicDate === day
    && (filter === "all" || visible.some(doctor => doctor.name === lastChange.doctorName));

  return (
    <div className="workspace">
      <aside className="sidebar">
        <a className="brand" href="#schedule" onClick={() => setView("schedule")}>
          <span className="brand-icon"><HeartPulse size={20} /></span>
          <span>Clinic Desk<small>Front office</small></span>
        </a>
        <nav aria-label="Workspace">
          <button className="nav-item" aria-current={view === "schedule" ? "page" : undefined} onClick={() => setView("schedule")}><CalendarDays size={17} /> Schedule</button>
          <button className="nav-item" aria-current={view === "activity" ? "page" : undefined} onClick={() => setView("activity")}><History size={16} /> Call activity</button>
        </nav>
      </aside>

      <main className="main" id="schedule">
        {view === "schedule" ? <>
        <header className="page-header">
          <div>
            <h1>Clinic schedule</h1>
            <p>{day ? label(day) : "Daily appointments and availability"}</p>
          </div>
          <ClinicClock />
        </header>

        <div className="columns">
          <div className="schedule">
            <section className="calendar" aria-label="Schedule dates">
              <div className="daybar">
                {day && <h2>{monthLabel.format(new Date(day + "T00:00:00Z"))}</h2>}
                <div className="date-controls">
                  <button className="icon-button" aria-label="Previous day" disabled={!day || day <= schedule?.today} onClick={() => selectDay(moveDay(day, -1))}><ChevronLeft size={17} /></button>
                  <button className="icon-button" aria-label="Next day" disabled={!day} onClick={() => selectDay(moveDay(day, 1))}><ChevronRight size={17} /></button>
                  <input aria-label="Schedule date" type="date" min={schedule?.today} value={day} onChange={event => event.target.value && selectDay(event.target.value)} />
                  <button className="quiet today" disabled={!schedule?.today || day === schedule.today} onClick={() => selectDay(schedule.today)}>Today</button>
                </div>
              </div>
              {week.length > 0 && <div className="week" aria-label="Days of the week">
                {week.map(value => <button className="week-day" key={value} aria-label={label(value)} aria-pressed={value === day} disabled={value < schedule?.today} onClick={() => value !== day && selectDay(value)}>
                  <span>{weekday.format(new Date(value + "T00:00:00Z"))}</span>
                  <strong>{Number(value.slice(-2))}</strong>
                </button>)}
              </div>}
            </section>

            {changedToday && <div className={"schedule-update " + lastChange.action} role="status">
              <CircleCheck size={16} />
              <span><strong>Appointment {lastChange.action}</strong> · {lastChange.doctorName} · {time.format(new Date(lastChange.startsAt))}</span>
            </div>}

            {scheduleError ? <div className="card error-state" role="alert">{scheduleError} <button className="quiet" onClick={() => refresh(day)}>Retry</button></div> : <>
              <section className="card" aria-labelledby="available-title">
                <div className="section-heading">
                  <div><Stethoscope size={17} className="section-icon" /><h2 id="available-title">Available slots</h2>{displayed && <span className="section-count">{openings.length} open</span>}</div>
                  <select aria-label="Filter by doctor" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All doctors</option>{doctors.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}</select>
                </div>
                {!displayed ? <p className="empty" role="status">Loading schedule…</p> : visible.map(doctor => {
                  const times = openings.filter(slot => slot.doctorId === doctor.id);
                  const reopened = lastChange?.action === "cancelled" && times.some(slot => slot.id === lastChange.slotId);
                  return <div className={reopened ? "doctor reopened-doctor" : "doctor"} key={doctor.id}>
                    <span className={"avatar avatar-" + doctors.indexOf(doctor) % 3} aria-hidden="true">{doctor.name.replace(/^Dr\.?\s+/i, "").slice(0, 2).toUpperCase()}</span>
                    <div className="doctor-name"><strong>{doctor.name}</strong><small>{doctor.specialty}</small></div>
                    <div className="slot-list">{times.length ? times.map(slot => <span className={lastChange?.action === "cancelled" && lastChange.slotId === slot.id ? "slot reopened" : "slot"} key={slot.id}>{time.format(new Date(slot.startsAt))}</span>) : <span className="muted-text">No openings</span>}</div>
                  </div>;
                })}
              </section>
              <section className="card" aria-labelledby="appointment-title">
                <div className="section-heading"><div><UsersRound size={17} className="section-icon" /><h2 id="appointment-title">Appointments</h2>{displayed && <span className="section-count">{visibleAppointments.length} booked</span>}</div></div>
                {displayed && visibleAppointments.length > 0 ?
                  <table><thead><tr><th scope="col">Time</th><th scope="col">Doctor</th><th scope="col">Phone</th></tr></thead><tbody>{visibleAppointments.map(item => <tr key={item.id} className={lastChange?.action === "booked" && lastChange.appointmentId === item.id ? "new-booking" : ""}><td>{time.format(new Date(item.startsAt))}</td><td>{doctors.find(d => d.id === item.doctorId)?.name}</td><td>•••• {item.phoneLast4}</td></tr>)}</tbody></table>
                  : <p className="empty">{loading ? "Loading appointments…" : filter === "all" ? "No appointments for this day." : "No appointments for this doctor."}</p>}
              </section>
            </>}
          </div>

          <section className="reception" id="reception" aria-labelledby="reception-title">
            <div className="reception-launcher card">
              <div className="reception-heading">
                <h2 id="reception-title">Voice reception</h2>
                <span className={"line-state " + status}><i />{receptionStatus}</span>
              </div>
              <div className="launcher-art" aria-hidden="true">
                <div className="launcher-orbit orbit-outer" />
                <div className="launcher-orbit orbit-inner" />
                <div className="launcher-handset"><Phone size={26} strokeWidth={1.65} /></div>
              </div>
              <div className="launcher-content">
                <p>Check availability, book, or cancel an appointment by voice.</p>
                <button className="primary-call" onClick={openCall}><Phone size={17} />{active ? "Call to connect" : "Start call"}</button>
                {status === "ended" && <button className="review-call" onClick={() => setPhoneOpen(true)}>
                  View last call <ArrowUpRight size={15} />
                </button>}
              </div>
            </div>
          </section>
        </div>

        </> : <>
          <header className="page-header">
            <div><h1>Call activity</h1><p>Review the latest call from this session.</p></div>
          </header>
          <section className="card activity-card" aria-labelledby="activity-title">
            <div className="section-heading"><div><History size={17} className="section-icon" /><h2 id="activity-title">Latest call</h2></div></div>
            {status === "idle" ? <div className="activity-empty">
              <p>No calls yet.</p>
              <button className="primary-call" onClick={openCall}><Phone size={16} />Start call</button>
            </div> : <div className="activity-entry">
              <span className="activity-icon"><Phone size={20} /></span>
              <div>
                <strong>Clinic Desk Reception</strong>
                <p>{receptionStatus} · {elapsed(seconds)}</p>
              </div>
              <button className="quiet" onClick={() => setPhoneOpen(true)}>{active ? "Call to connect" : "View call"} <ArrowUpRight size={15} /></button>
              {receipt && <p className="activity-outcome"><CircleCheck size={16} /> <strong>Appointment {receipt.action}</strong><span>{receipt.doctorName} · {label(receipt.clinicDate)} · {time.format(new Date(receipt.startsAt))}</span></p>}
            </div>}
          </section>
        </>}

        <audio ref={speaker} autoPlay />
        <CallPhone open={phoneOpen} status={status} speaking={speaking} timer={elapsed(seconds)}
          muted={muted} callError={callError} phoneAudio={phoneAudio} turns={turns} interim={interim}
          receipt={receipt} receiptDate={receipt && label(receipt.clinicDate)}
          receiptTime={receipt && time.format(new Date(receipt.startsAt))}
          onStart={startCall} onEnd={endCall} onMute={toggleMic} onClose={() => setPhoneOpen(false)}
          onViewDate={() => {
            setView("schedule");
            setFilter("all");
            selectDay(receipt.clinicDate);
            setPhoneOpen(false);
            document.getElementById("schedule").scrollIntoView();
          }}
          onEnableAudio={needsPlayback ? async () => {
            try { await speaker.current.play(); setNeedsPlayback(false); } catch { /* Keep the action available. */ }
          } : null}
        />
      </main>
    </div>
  );
}
