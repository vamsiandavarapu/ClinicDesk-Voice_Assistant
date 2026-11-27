"use client";

import { useEffect, useRef } from "react";
import {
  ArrowUpRight, CircleCheck, HeartPulse, MessageSquare, Mic, MicOff,
  Minimize2, Phone, PhoneOff, X,
} from "lucide-react";

function Waveform({ audio, open, connected, muted }) {
  const container = useRef(null);

  useEffect(() => {
    if (!open || !connected) return;
    const bars = Array.from(container.current.children);
    const samples = bars.map(() => ({ level: 0, channel: "" }));
    let previous = 0;
    let frame;
    function draw(now) {
      if (now - previous >= 40) {
        previous = now;
        const caller = muted ? 0 : audio.current?.level("caller") ?? 0;
        const reception = audio.current?.level("reception") ?? 0;
        samples.shift();
        samples.push({
          level: Math.max(caller, reception),
          channel: caller > reception ? "caller" : "reception",
        });
        bars.forEach((bar, index) => {
          const { level, channel } = samples[index];
          bar.style.setProperty("--level", 0.055 + level * 0.945);
          bar.classList.toggle("caller-level", channel === "caller");
        });
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      bars.forEach(bar => {
        bar.style.removeProperty("--level");
        bar.classList.remove("caller-level");
      });
    };
  }, [audio, connected, muted, open]);

  return <div className="phone-wave" ref={container} aria-hidden="true">
    {Array.from({ length: 37 }, (_, i) => <span key={i} />)}
  </div>;
}

export default function CallPhone({
  open, status, speaking, timer, muted, callError, phoneAudio,
  turns, interim, receipt, receiptDate, receiptTime,
  onStart, onEnd, onMute, onClose, onViewDate, onEnableAudio,
}) {
  const dialog = useRef(null);
  const transcript = useRef(null);
  const connected = status === "connected";
  const active = connected || status === "connecting";

  useEffect(() => {
    const phone = dialog.current;
    if (open && !phone.open) phone.showModal();
    if (!open && phone.open) phone.close();
  }, [open]);

  useEffect(() => {
    const log = transcript.current;
    if (open && log) log.scrollTop = log.scrollHeight;
  }, [open, turns, interim, receipt]);

  const stateLabel = {
    idle: "Ready", connecting: "Ringing…", connected: speaking ? "Reception speaking" : "Connected",
    ended: "Call ended", error: "Connection failed",
  }[status];

  return (
    <dialog className="call-shell" ref={dialog} aria-labelledby="caller-name" onCancel={event => {
      event.preventDefault();
      onClose();
    }}>
      <div className={"phone-screen " + status}>
        <div className="phone-head">
          <div className="phone-toolbar">
            <span className="line-label"><Phone size={12} /> Voice reception</span>
            <span className="phone-speaker" aria-hidden="true" />
            <button type="button" className="phone-dismiss" onClick={onClose} aria-label={active ? "Minimize call" : "Close phone"}>
              {active ? <Minimize2 size={16} /> : <X size={19} />}
            </button>
          </div>
          <div className="caller">
            <span className="caller-mark"><HeartPulse size={27} strokeWidth={1.65} /></span>
            <h2 id="caller-name">Clinic Desk Reception</h2>
            <div className="call-state" role="status"><i /><span key={status}>{stateLabel}</span></div>
            <div className="timer-space">{(connected || status === "ended") && <span className="call-timer" aria-label={"Call duration " + timer}>{timer}</span>}</div>
          </div>
          <Waveform audio={phoneAudio} open={open} connected={connected} muted={muted} />
        </div>

        <div className="phone-conversation">
          <div className="transcript-header">
            <MessageSquare size={15} />
            <h3>{active ? "Live transcript" : "Call transcript"}</h3>
            {connected && <span className="live-label">Live</span>}
          </div>
          <div className="phone-scroll">
            <div className="transcript" ref={transcript} role="log" aria-label="Call transcript">
              {!turns.length && !interim && <p className="empty-transcript">{connected
                ? "Waiting for the first words…"
                : status === "connecting" ? "Your conversation will appear here once connected." : "No transcript for this call."}</p>}
              {turns.map((turn, index) => <p className={turn.role === "You" ? "user-turn" : ""} key={index}><strong>{turn.role}</strong>{turn.text}</p>)}
              {interim && <p className="interim"><strong>You</strong>{interim}</p>}
            </div>
            {receipt && <div className={"receipt " + receipt.action} role="status">
              <CircleCheck size={19} />
              <div><strong>Appointment {receipt.action}</strong><p>{receipt.doctorName} · {receiptDate}</p><p className="receipt-detail">{receiptTime} · •••• {receipt.phoneLast4}</p></div>
              <button type="button" className="receipt-link" onClick={onViewDate}>View schedule <ArrowUpRight size={14} /></button>
            </div>}
          </div>
        </div>

        <div className="phone-footer">
          {onEnableAudio && <button className="enable-audio" onClick={onEnableAudio}>Enable call audio</button>}
          {callError && <p role="alert" className="call-error">{callError}</p>}
          {active ? <div className="phone-actions">
            <button className="phone-control" disabled={!connected} aria-pressed={muted} onClick={onMute}><span>{muted ? <MicOff size={22} /> : <Mic size={22} />}</span>{muted ? "Unmute" : "Mute"}</button>
            <button className="phone-control hangup" onClick={onEnd}><span><PhoneOff size={22} /></span> End call</button>
          </div> : <div className="phone-actions">
            <button className="phone-control" onClick={onClose}><span><X size={22} /></span> Done</button>
            <button className="phone-control dial-again" onClick={onStart}><span><Phone size={22} /></span> Call again</button>
          </div>}
        </div>
      </div>
    </dialog>
  );
}
