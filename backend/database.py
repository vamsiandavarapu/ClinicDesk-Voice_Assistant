import sqlite3
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo


DATABASE_PATH = Path(__file__).with_name("appointments.db")
CLINIC_TIMEZONE = ZoneInfo("Asia/Kolkata")


# Mock schedules in clinic-local time. The original three daily slots remain for
# the initial doctors so existing and fresh databases show the same schedule.
DEMO_DOCTORS = (
    ("Dr Rao", "General Physician", ("09:15", "11:45", "15:00", "16:30")),
    ("Dr Shah", "Dermatologist", ("09:15", "10:30", "11:45", "15:00", "17:15")),
    ("Dr Mehta", "Cardiologist", ("09:15", "11:45", "14:15", "15:00", "16:45")),
    ("Dr Iyer", "Pediatrician", ("09:00", "10:45", "13:30", "16:00")),
    ("Dr Reddy", "Orthopedic Surgeon", ("10:00", "12:30", "14:45", "17:30")),
    ("Dr Nair", "ENT Specialist", ("09:45", "11:15", "14:00", "16:15")),
    ("Dr Patel", "Ophthalmologist", ("10:15", "12:00", "15:30", "17:00")),
    ("Dr Sen", "Gynecologist", ("09:30", "11:30", "14:30", "16:45")),
)

SPECIALTY_ALIASES = {
    "general physician": ("general", "general medicine", "general practitioner", "gp"),
    "dermatologist": ("skin", "skin doctor", "skin specialist", "dermatology"),
    "cardiologist": ("heart", "heart doctor", "heart specialist", "cardiology"),
    "pediatrician": ("pediatrics", "paediatrics", "paediatrician", "child doctor", "children's doctor"),
    "orthopedic surgeon": ("orthopedics", "orthopaedics", "orthopedist", "orthopedic", "orthopaedic surgeon", "bone doctor"),
    "ent specialist": ("ent", "ent doctor", "ear nose throat", "ear nose and throat", "otolaryngology"),
    "ophthalmologist": ("ophthalmology", "eye doctor", "eye specialist", "eye"),
    "gynecologist": ("gynecology", "gynaecology", "gynaecologist", "ob gyn", "obgyn", "women's health"),
}


def get_connection():
    connection = sqlite3.connect(DATABASE_PATH, timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database():
    with get_connection() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS doctors (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                specialty TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS slots (
                id INTEGER PRIMARY KEY,
                doctor_id INTEGER NOT NULL,
                starts_at TEXT NOT NULL,
                FOREIGN KEY (doctor_id) REFERENCES doctors(id),
                UNIQUE (doctor_id, starts_at)
            );

            CREATE TABLE IF NOT EXISTS appointments (
                id INTEGER PRIMARY KEY,
                slot_id INTEGER NOT NULL UNIQUE,
                phone_digits TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (slot_id) REFERENCES slots(id),
                CHECK (
                    length(phone_digits) = 10
                    AND phone_digits NOT GLOB '*[^0-9]*'
                )
            );
            """
        )

        connection.executemany(
            "INSERT OR IGNORE INTO doctors (name, specialty) VALUES (?, ?)",
            [(name, specialty) for name, specialty, _ in DEMO_DOCTORS],
        )
        doctor_ids = {
            row["name"]: row["id"]
            for row in connection.execute("SELECT id, name FROM doctors")
        }

        today = datetime.now(CLINIC_TIMEZONE).date()
        dates = [today + timedelta(days=offset) for offset in range(7)]
        slot_rows = [
            (
                doctor_ids[name],
                datetime.combine(day, time.fromisoformat(start), tzinfo=CLINIC_TIMEZONE).isoformat(),
            )
            for name, _, starts in DEMO_DOCTORS
            for day in dates
            for start in starts
        ]
        connection.executemany(
            "INSERT OR IGNORE INTO slots (doctor_id, starts_at) VALUES (?, ?)",
            slot_rows,
        )


def check_doctor_availability(doctor_name="", requested_date=None, specialty=None):
    """
    Return a directory or one day of future, unbooked slots for one doctor.

    requested_date must be YYYY-MM-DD when provided.
    """
    initialize_database()
    clean_name = (doctor_name or "").lower().replace(".", "").strip()

    if clean_name.startswith("doctor "):
        clean_name = clean_name[len("doctor "):].strip()
    elif clean_name.startswith("dr "):
        clean_name = clean_name[len("dr "):].strip()

    if requested_date:
        try:
            selected_date = date.fromisoformat(requested_date)
        except ValueError:
            return {
                "status": "invalid_date",
                "message": "Use a date in YYYY-MM-DD format.",
            }
    else:
        selected_date = None

    now = datetime.now(CLINIC_TIMEZONE)

    with get_connection() as connection:
        doctors = connection.execute(
            "SELECT id, name, specialty FROM doctors"
        ).fetchall()

        directory = [{"doctor": row["name"], "specialty": row["specialty"]} for row in doctors]
        if not clean_name and not specialty:
            return {"status": "doctor_directory", "available_doctors": directory}

        doctor = next(
            (row for row in doctors if row["name"].lower().removeprefix("dr ").strip() == clean_name),
            None,
        )
        if doctor is None and not clean_name and specialty:
            spoken = specialty.casefold().replace(".", "").replace(",", " ").replace("-", " ")
            spoken = " ".join(spoken.split())
            wanted = next(
                (name for name, aliases in SPECIALTY_ALIASES.items() if spoken in aliases),
                spoken,
            )
            doctor = next((row for row in doctors if row["specialty"].casefold() == wanted), None)

        if doctor is None:
            return {"status": "doctor_not_found", "available_doctors": directory}

        rows = connection.execute(
            """
            SELECT s.id, s.starts_at
            FROM slots AS s
            LEFT JOIN appointments AS a ON a.slot_id = s.id
            WHERE s.doctor_id = ?
              AND a.id IS NULL
            ORDER BY s.starts_at
            """,
            (doctor["id"],),
        ).fetchall()

    available_slots = []
    offered_date = selected_date

    for row in rows:
        starts_at = datetime.fromisoformat(row["starts_at"])

        if starts_at <= now:
            continue

        if offered_date is None:
            offered_date = starts_at.date()
        if starts_at.date() != offered_date:
            continue

        available_slots.append(
            {
                "slot_id": row["id"],
                "date": starts_at.strftime("%Y-%m-%d"),
                "time": starts_at.strftime("%I:%M %p").lstrip("0"),
                "timezone": "Asia/Kolkata",
            }
        )

    if not available_slots:
        return {
            "status": "no_openings",
            "doctor": doctor["name"],
            "date": requested_date,
            "slots": [],
        }

    return {
        "status": "openings",
        "doctor": doctor["name"],
        "specialty": doctor["specialty"],
        "slots": available_slots,
    }



def get_slot_details(slot_id):
    connection = get_connection()
    try:
        slot = connection.execute(
            """
            SELECT s.id, s.starts_at, d.name AS doctor_name, a.id AS appointment_id
            FROM slots AS s
            JOIN doctors AS d ON d.id = s.doctor_id
            LEFT JOIN appointments AS a ON a.slot_id = s.id
            WHERE s.id = ?
            """,
            (slot_id,),
        ).fetchone()
        if slot is None:
            return {"status": "slot_not_found"}
        if slot["appointment_id"] is not None:
            return {"status": "slot_taken"}
        if datetime.fromisoformat(slot["starts_at"]) <= datetime.now(CLINIC_TIMEZONE):
            return {"status": "slot_in_past"}
        return {
            "status": "slot_available",
            "appointment": {
                "slot_id": slot["id"],
                "doctor": slot["doctor_name"],
                "starts_at": slot["starts_at"],
            },
        }
    finally:
        connection.close()


def book_appointment(slot_id, phone_digits):
    """
    Book one future slot for a 10-digit phone number.

    Call this function only after the caller has confirmed
    the phone number and appointment details.
    """
    if not isinstance(phone_digits, str):
        return {"status": "invalid_phone"}

    phone_digits = phone_digits.strip()

    if (
        len(phone_digits) != 10
        or not phone_digits.isascii()
        or not phone_digits.isdigit()
    ):
        return {"status": "invalid_phone"}

    try:
        slot_id = int(slot_id)
    except (TypeError, ValueError):
        return {"status": "invalid_slot"}

    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        now = datetime.now(CLINIC_TIMEZONE)

        # Remove completed demo appointments so an old visit does not
        # prevent the same phone number from making a new booking.
        old_appointments = connection.execute(
            """
            SELECT a.id, s.starts_at
            FROM appointments AS a
            JOIN slots AS s ON s.id = a.slot_id
            """
        ).fetchall()

        for appointment in old_appointments:
            starts_at = datetime.fromisoformat(appointment["starts_at"])
            ends_at = starts_at + timedelta(minutes=30)

            if ends_at <= now:
                connection.execute(
                    "DELETE FROM appointments WHERE id = ?",
                    (appointment["id"],),
                )

        slot = connection.execute(
            """
            SELECT
                s.id,
                s.starts_at,
                d.name AS doctor_name
            FROM slots AS s
            JOIN doctors AS d ON d.id = s.doctor_id
            WHERE s.id = ?
            """,
            (slot_id,),
        ).fetchone()

        if slot is None:
            connection.rollback()
            return {"status": "slot_not_found"}

        starts_at = datetime.fromisoformat(slot["starts_at"])

        if starts_at <= now:
            connection.rollback()
            return {"status": "slot_in_past"}

        existing_appointment = connection.execute(
            """
            SELECT
                a.id,
                s.starts_at,
                d.name AS doctor_name
            FROM appointments AS a
            JOIN slots AS s ON s.id = a.slot_id
            JOIN doctors AS d ON d.id = s.doctor_id
            WHERE a.phone_digits = ?
            """,
            (phone_digits,),
        ).fetchone()

        if existing_appointment:
            connection.rollback()
            return {
                "status": "phone_already_booked",
                "appointment": {
                    "appointment_id": existing_appointment["id"],
                    "doctor": existing_appointment["doctor_name"],
                    "starts_at": existing_appointment["starts_at"],
                },
            }

        existing_slot = connection.execute(
            "SELECT id FROM appointments WHERE slot_id = ?",
            (slot_id,),
        ).fetchone()

        if existing_slot:
            connection.rollback()
            return {"status": "slot_taken"}

        cursor = connection.execute(
            """
            INSERT INTO appointments (slot_id, phone_digits)
            VALUES (?, ?)
            """,
            (slot_id, phone_digits),
        )

        connection.commit()

        return {
            "status": "booked",
            "appointment": {
                "appointment_id": cursor.lastrowid,
                "slot_id": slot["id"],
                "doctor": slot["doctor_name"],
                "starts_at": slot["starts_at"],
                "phone_digits": phone_digits,
            },
        }

    except sqlite3.IntegrityError:
        connection.rollback()
        return {"status": "booking_conflict"}

    except sqlite3.OperationalError:
        connection.rollback()
        return {"status": "database_unavailable"}

    finally:
        connection.close()


def find_appointment(phone_digits):
    """
    Find an upcoming appointment using the spoken phone number.
    """
    if not isinstance(phone_digits, str):
        return {"status": "invalid_phone"}

    phone_digits = phone_digits.strip()

    if (
        len(phone_digits) != 10
        or not phone_digits.isascii()
        or not phone_digits.isdigit()
    ):
        return {"status": "invalid_phone"}

    connection = get_connection()

    try:
        appointment = connection.execute(
            """
            SELECT
                a.id AS appointment_id,
                a.slot_id,
                a.phone_digits,
                s.starts_at,
                d.name AS doctor_name
            FROM appointments AS a
            JOIN slots AS s ON s.id = a.slot_id
            JOIN doctors AS d ON d.id = s.doctor_id
            WHERE a.phone_digits = ?
            """,
            (phone_digits,),
        ).fetchone()

        if appointment is None:
            return {"status": "appointment_not_found"}

        starts_at = datetime.fromisoformat(appointment["starts_at"])

        if starts_at <= datetime.now(CLINIC_TIMEZONE):
            return {"status": "appointment_not_found"}

        return {
            "status": "appointment_found",
            "appointment": {
                "appointment_id": appointment["appointment_id"],
                "slot_id": appointment["slot_id"],
                "doctor": appointment["doctor_name"],
                "starts_at": appointment["starts_at"],
                "phone_digits": appointment["phone_digits"],
            },
        }

    finally:
        connection.close()


def cancel_appointment(appointment_id, phone_digits):
    """
    Cancel the selected upcoming appointment.

    Call this function only after the caller has confirmed
    the phone number and appointment details.
    """
    if not isinstance(phone_digits, str):
        return {"status": "invalid_phone"}

    phone_digits = phone_digits.strip()

    if (
        len(phone_digits) != 10
        or not phone_digits.isascii()
        or not phone_digits.isdigit()
    ):
        return {"status": "invalid_phone"}

    try:
        appointment_id = int(appointment_id)
    except (TypeError, ValueError):
        return {"status": "invalid_appointment"}

    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        appointment = connection.execute(
            """
            SELECT
                a.id AS appointment_id,
                a.slot_id,
                s.starts_at,
                d.name AS doctor_name
            FROM appointments AS a
            JOIN slots AS s ON s.id = a.slot_id
            JOIN doctors AS d ON d.id = s.doctor_id
            WHERE a.id = ?
              AND a.phone_digits = ?
            """,
            (appointment_id, phone_digits),
        ).fetchone()

        if appointment is None:
            connection.rollback()
            return {"status": "appointment_not_found"}

        starts_at = datetime.fromisoformat(appointment["starts_at"])

        if starts_at <= datetime.now(CLINIC_TIMEZONE):
            connection.rollback()
            return {"status": "appointment_not_found"}

        connection.execute(
            """
            DELETE FROM appointments
            WHERE id = ? AND phone_digits = ?
            """,
            (appointment_id, phone_digits),
        )

        connection.commit()

        return {
            "status": "cancelled",
            "appointment": {
                "appointment_id": appointment["appointment_id"],
                "slot_id": appointment["slot_id"],
                "doctor": appointment["doctor_name"],
                "starts_at": appointment["starts_at"],
                "phone_digits": phone_digits,
            },
        }

    except sqlite3.OperationalError:
        connection.rollback()
        return {"status": "database_unavailable"}

    finally:
        connection.close()
