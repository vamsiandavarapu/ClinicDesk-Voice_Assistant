from contextlib import closing
from datetime import date, datetime, time, timedelta
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from database import CLINIC_TIMEZONE, get_connection, initialize_database


def mount_dashboard(app: FastAPI):
    @app.get("/api/schedule")
    def schedule(date: date | None = None):
        initialize_database()
        now = datetime.now(CLINIC_TIMEZONE)
        day = date or now.date()
        start = datetime.combine(day, time.min, CLINIC_TIMEZONE)
        end = start + timedelta(days=1)
        with closing(get_connection()) as connection:
            connection.execute("BEGIN")
            doctors = connection.execute(
                "SELECT id, name, specialty FROM doctors ORDER BY id"
            ).fetchall()
            slots = connection.execute(
                """
                SELECT s.id, s.doctor_id, s.starts_at, a.id AS appointment_id,
                       substr(a.phone_digits, -4) AS phone_last4
                FROM slots AS s
                LEFT JOIN appointments AS a ON a.slot_id = s.id
                WHERE s.starts_at >= ? AND s.starts_at < ?
                ORDER BY s.starts_at, s.doctor_id
                """,
                (start.isoformat(), end.isoformat()),
            ).fetchall()

        return {
            "date": day.isoformat(),
            "today": now.date().isoformat(),
            "timezone": CLINIC_TIMEZONE.key,
            "doctors": [dict(doctor) for doctor in doctors],
            "availableSlots": [
                {"id": slot["id"], "doctorId": slot["doctor_id"], "startsAt": slot["starts_at"]}
                for slot in slots
                if slot["appointment_id"] is None and datetime.fromisoformat(slot["starts_at"]) > now
            ],
            "appointments": [
                {
                    "id": slot["appointment_id"], "slotId": slot["id"],
                    "doctorId": slot["doctor_id"], "startsAt": slot["starts_at"],
                    "phoneLast4": slot["phone_last4"],
                }
                for slot in slots
                if slot["appointment_id"] is not None
            ],
        }

    frontend = Path(__file__).resolve().parents[1] / "frontend" / "out"
    if frontend.is_dir():
        app.mount("/", StaticFiles(directory=frontend, html=True), name="dashboard")
