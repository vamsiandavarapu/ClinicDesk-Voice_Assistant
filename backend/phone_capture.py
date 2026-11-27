"""Resolve a phone from caller turns within one call, without using model arguments."""
import re

DIGITS = dict(zip("zero one two three four five six seven eight nine".split(), "0123456789"))
DIGITS["oh"] = "0"
UNIT = r"(?:[0-9]+|" + "|".join(DIGITS) + r")"
RUN = re.compile(r"(?<!\w)" + UNIT + r"(?:[\s,().\-–‑]+" + UNIT + r")*(?!\w)", re.I)
PHONE = re.compile(r"\b(phone|mobile|number|digits)\b", re.I)
REJECT = re.compile(r"\b(not my (?:phone|number)|wrong number|ignore that number|that(?:'s| is) (?:wrong|incorrect))\b", re.I)


SIDE = re.compile(r"\b(last|end(?:ing)?|ends|suffix|first|start(?:ing)?|starts|beginning|prefix)\b", re.I)


def position(text):
    match = SIDE.search(text)
    if match:
        return "end" if match[0].lower() in {"last", "end", "ending", "ends", "suffix"} else "start"


def phone_state(messages):
    state = {"status": "need_phone"}
    parts = {}
    previous_question = ""
    adjacent = None
    for turn in messages:
        text = turn["content"].lower()
        if turn["role"] == "assistant":
            previous_question = text
            adjacent = None
            continue
        question, previous_question = previous_question, ""
        if REJECT.search(text):
            state, parts, adjacent = {"status": "need_phone"}, {}, None
            text = REJECT.split(text)[-1]
            if not PHONE.search(text):
                continue
        # Isolate the phone clause so an appointment time cannot supply digits.
        marker = re.search(r"\b(?:phone|mobile)(?: number)?\s*(?:is|:)?|\bnumber (?:is|:)", text)
        clause = text[marker.end():] if marker else text
        runs = []
        for match in RUN.finditer(clause):
            tokens = re.findall(UNIT, match[0].lower())
            digits = "".join(DIGITS.get(token, token) for token in tokens)
            if len(digits) >= 2:
                runs.append(digits)
        side = position(text)
        standalone = RUN.fullmatch(clause.strip(" .,!?")) is not None
        repairing = state["status"] in {"incomplete", "fragment", "missing_part"}
        if not runs:
            if state["status"] != "fragment":
                adjacent = None
                continue
            if not side and re.fullmatch(r"(yes|yeah|correct|that's right)[.! ]*", text):
                side = position(question) if " or " not in question else None
            if not side:
                continue
            digits = state["heard"]
        else:
            if not (marker or PHONE.search(text) or standalone or PHONE.search(question) or
                    (repairing and (side or "i said" in text or position(question)))):
                continue
            if len(runs) != 1:
                state, parts, adjacent = {"status": "need_phone"}, {}, None
                continue
            digits = runs[0]
            if len(digits) == 10:
                state, parts, adjacent = {"status": "captured", "phone": digits}, {}, None
                continue
            if adjacent and standalone and len(digits) == 5:
                state = {"status": "captured", "phone": adjacent + digits}
                adjacent, parts = None, {}
                continue
            adjacent = None
            if state["status"] == "missing_part" and not side:
                side = position(question)
            if len(digits) != 5 or (not repairing and not side):
                repeated = state.get("heard") == digits
                state = {"status": "incomplete", "heard": digits, "count": len(digits), "repeated": repeated}
                parts = {}
                if len(digits) == 5 and (marker or PHONE.search(question)):
                    adjacent = digits
                continue
            if not side:
                state = {"status": "fragment", "heard": digits}
                continue
        parts[side] = digits
        if "start" in parts and "end" in parts:
            state = {"status": "captured", "phone": parts["start"] + parts["end"]}
            parts = {}
        else:
            state = {"status": "missing_part", "ask_for": "first five" if side == "end" else "last five"}
    return state


def caller_phone(messages):
    return phone_state(messages).get("phone")
