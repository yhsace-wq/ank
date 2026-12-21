import os, sys, shutil, struct, zlib
from anki.collection import Collection, ExportAnkiPackageOptions, DeckIdLimit
out = sys.argv[1]
d = "/tmp/ankitest/colwork"; shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
col = Collection(os.path.join(d, "collection.anki2"))
# tiny PNG
def png():
    raw = b"\x00\xff\x00\x00"
    def chunk(t, b): return struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
fname = col.media.write_data("heart.png", png())
top = col.decks.id("Pharm")
sub = col.decks.id("Pharm::Cardio")
basic = col.models.by_name("Basic")
rev = col.models.by_name("Basic (and reversed card)")
cloze = col.models.by_name("Cloze")
typ = col.models.by_name("Basic (type in the answer)")
drugs = [("Metoprolol", "Beta-1 selective blocker"), ("Lisinopril", "ACE inhibitor"), ("Losartan", "Angiotensin II receptor blocker"),
         ("Amlodipine", "Dihydropyridine calcium channel blocker"), ("Furosemide", "Loop diuretic"), ("Spironolactone", "Aldosterone antagonist"),
         ("Digoxin", "Na/K ATPase inhibitor"), ("Atorvastatin", "HMG-CoA reductase inhibitor")]
for i, (f, b) in enumerate(drugs):
    n = col.new_note(basic); n["Front"] = f"Mechanism of <b>{f}</b>?"; n["Back"] = b
    if i == 0: n["Back"] += f'<br><img src="{fname}">'
    n.tags = ["cardio"]; col.add_note(n, sub)
n = col.new_note(rev); n["Front"] = "Kidney"; n["Back"] = "Nephron"; col.add_note(n, top)
n = col.new_note(cloze); n["Text"] = "{{c1::Warfarin}} inhibits vitamin {{c2::K::letter}} epoxide reductase"; col.add_note(n, top)
n = col.new_note(typ); n["Front"] = "Antidote for heparin?"; n["Back"] = "Protamine sulfate"; col.add_note(n, top)
# review some cards so scheduling exists
cids = col.find_cards("Metoprolol or Lisinopril")
col.sched.set_due_date(cids, "5!")
print("review cards", cids)
print("cards", col.card_count(), "notes", col.note_count())
for legacy in (False, True):
    p = os.path.join(out, "pharm_legacy.apkg" if legacy else "pharm_new.apkg")
    col.export_anki_package(out_path=p, options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=False, with_media=True, legacy=legacy), limit=DeckIdLimit(top))
    print(p, os.path.getsize(p))
col.close()
