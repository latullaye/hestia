#!/usr/bin/env python3
"""Exports the books of Brique (the family's former local accounting app, SQLite) into one JSON file that Hestia imports
in the app (Immeuble › Reprendre les données de Brique), signed in with both factors: nothing goes through a server
key, and the data never enters this repository.

    python3 scripts/brique-export.py <path to brique.db> <output.json> [<folder for the documents>]

Standard library only. Every row gets a stable id (uuid5 of Brique's table and id): importing twice updates, never
duplicates. The file also carries Brique's own figures, computed here straight from its tables (balances at each year
end, income statement per year), so that Hestia can check, after the import, that its reports say the same.
Format brique-export/7: the books, the bank, renting, bills and works, the mortgage rates, the TAL, the building's
valuations, the economic rent of the family's own unit, and the documents: the PDF statements (each statement line with
the page it is printed on, found in the PDF's text when pdfplumber is installed), the bills' files and the TAL's
papers. Given a folder, the files are copied into it, to be sent from the app (Immeuble › Aperçu › Pièces): the JSON only
describes them (name, size, sha256).
Anything that does not fit Hestia's rules is reported in `anomalies`, never silently changed.
"""
import hashlib, json, math, os, shutil, sqlite3, sys, uuid
from datetime import datetime, timezone

NS = uuid.UUID("6f1c1e0a-3c55-4f7e-9d0b-6b0f2f0c4b1a")  # Hestia's namespace for ids coming from Brique
sid = lambda table, key: str(uuid.uuid5(NS, f"brique:{table}:{key}"))
cents = lambda x: int(round((x or 0) * 100))

SOURCES = {"import_csv": "bank", "import_pdf": "bank", "manual": "manual", "lease_auto": "rent", "lease_payment": "rent",
           "prepaid_application": "rent", "lease_adjustment": "rent", "bill_record": "bill", "bill_payment": "bill",
           "adjustment-er": "adjustment", "adjustment-final": "adjustment", "system": "adjustment"}
NATURAL_DEBIT = ("actif", "depense")


MIME = {".pdf": "application/pdf", ".eml": "message/rfc822", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
MAX_SIZE = 52_428_800  # Supabase's free plan: 50 Mo a file


def pdf_pages(path):
    """Each page's text, or None without pdfplumber (the lines then have no page)."""
    try:
        import pdfplumber
    except ImportError:
        return None
    try:
        with pdfplumber.open(path) as pdf:
            return [p.extract_text() or "" for p in pdf.pages]
    except Exception:
        return None


def money_forms(x):
    """An amount as a Desjardins statement prints it: 1 262.53 (and 1 262,53, to be safe)."""
    i, d = f"{abs(x):.2f}".split(".")
    sp = f"{int(i):,}".replace(",", " ")
    return (f"{sp}.{d}", f"{sp},{d}")


def page_of(pages, amount, balance):
    """The page where the line's amount is printed (with its balance, when several pages have the amount)."""
    if not pages or not amount:
        return None
    hit = [k for k, t in enumerate(pages) if any(f in t for f in money_forms(amount))]
    if balance is not None and len(hit) > 1:
        both = [k for k in hit if any(f in pages[k] for f in money_forms(balance))]
        hit = both or hit
    return hit[0] + 1 if hit else None


def main(db_path, out_path, pieces_dir=None):
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    q = lambda sql, *a: db.execute(sql, a).fetchall()
    config = {r["key"]: r["value"] for r in q("select key, value from building_config")}
    anomalies = []

    building_id = sid("building", 1)
    building = {"id": building_id, "name": "Immeuble", "address": config.get("building.address"), "acquired_on": None, "note": "Repris de Brique"}

    # Units: Brique's rented units, plus the one where the family lives (only in its settings)
    units, unit_ids = [], {}
    for r in q("select id, code, address, sort_order from units order by sort_order"):
        unit_ids[r["code"]] = sid("unit", r["code"])
        units.append({"id": unit_ids[r["code"]], "building_id": building_id, "code": r["code"], "label": r["address"],
                      "owner_occupied": False, "sort_order": r["sort_order"], "active": True, "note": None})
    owner = config.get("building.owner_unit")
    used = {r[0] for r in q("select distinct unit_code from journal_line_allocations")}
    for code in sorted(used | ({owner} if owner else set())):
        if code not in unit_ids:
            unit_ids[code] = sid("unit", code)
            units.append({"id": unit_ids[code], "building_id": building_id, "code": code, "label": None,
                          "owner_occupied": code == owner, "sort_order": len(units) + 1, "active": True, "note": None})
    for u in units:
        u["owner_occupied"] = u["code"] == owner

    # Chart of accounts
    accounts, acc_by_id = [], {}
    for r in q("select id, code, name, type, parent_id, allocatable, active from accounts order by code"):
        acc_by_id[r["id"]] = r
        accounts.append({"id": sid("account", r["id"]), "code": r["code"], "name": r["name"], "kind": r["type"],
                         "parent_id": sid("account", r["parent_id"]) if r["parent_id"] else None,
                         "allocatable": bool(r["allocatable"]), "active": bool(r["active"]), "note": None})

    # Entries, their lines in one row
    allocs = {}
    for r in q("select journal_line_id, unit_code, amount, percent from journal_line_allocations order by id"):
        allocs.setdefault(r["journal_line_id"], []).append(r)
    lines_of = {}
    for r in q("select id, entry_id, account_id, debit, credit, memo from journal_lines order by id"):
        lines_of.setdefault(r["entry_id"], []).append(r)
    entries = []
    for e in q("select id, date, description, source, source_ref from journal_entries order by date, id"):
        lines = []
        for l in lines_of.get(e["id"], []):
            acc = acc_by_id[l["account_id"]]
            line = {"account_id": sid("account", l["account_id"]), "debit": cents(l["debit"]) / 100, "credit": cents(l["credit"]) / 100}
            if l["memo"]:
                line["memo"] = l["memo"]
            al = allocs.get(l["id"], [])
            if acc["allocatable"]:
                line["allocation"] = [{"unit_id": unit_ids[a["unit_code"]], "percent": round(a["percent"], 4), "amount": abs(cents(a["amount"])) / 100} for a in al]
            elif al:
                anomalies.append({"kind": "allocation_on_neutral_account", "entry": e["id"], "date": e["date"], "account": acc["code"],
                                  "detail": f"Répartition par logement sur le compte {acc['code']}, qui ne se répartit pas : retirée à la reprise."})
            lines.append(line)
        entries.append({"id": sid("entry", e["id"]), "building_id": building_id, "entry_date": e["date"], "description": e["description"],
                        "source": SOURCES.get(e["source"], "import"), "source_ref": f"brique:{e['id']}:{e['source']}" + (f":{e['source_ref']}" if e["source_ref"] else ""),
                        "lines": lines, "reverses_id": None, "note": None})
        if sum(cents(l["debit"]) for l in lines_of.get(e["id"], [])) != sum(cents(l["credit"]) for l in lines_of.get(e["id"], [])):
            anomalies.append({"kind": "unbalanced", "entry": e["id"], "date": e["date"], "detail": "Écriture déséquilibrée dans Brique."})

    # The bank: its accounts, the lines of its statements (and the entry that records each), the rules
    acc_by_code = {r["code"]: r for r in acc_by_id.values()}
    banks, bank_ids, bank_ledger = [], {}, set()
    for r in q("select bank_code, label, account_code from bank_account_mappings order by id"):
        code, a = r["bank_code"], acc_by_code.get(r["account_code"])
        if not a:
            anomalies.append({"kind": "bank_without_account", "detail": f"Compte bancaire {code} relié au compte {r['account_code']}, absent du plan comptable : laissé de côté."})
            continue
        bank_ids[code] = sid("bank", code)
        bank_ledger.add(a["code"])
        banks.append({"id": bank_ids[code], "building_id": building_id, "code": code, "label": r["label"],
                      "kind": "pret" if code.startswith("PR") else "parts" if code == "CS" else "courant",
                      "ledger_account_id": sid("account", a["id"]), "active": True, "note": None})
    entry_set = {e["id"] for e in q("select id from journal_entries")}
    transactions = []
    for r in q("""select id, file_id, folio, date, sequence, description, withdrawal, deposit, balance, interest, entry_id, status
                  from imported_transactions order by date, id"""):
        if r["folio"] not in bank_ids:
            anomalies.append({"kind": "transaction_without_bank", "date": r["date"], "detail": f"Ligne de relevé du compte {r['folio']}, inconnu : laissée de côté."})
            continue
        w, d = cents(r["withdrawal"]), cents(r["deposit"])
        loan = r["folio"].startswith("PR")
        # On a loan's statement, Brique keeps the capital repaid as a withdrawal and the interest, negative, apart
        transactions.append({"id": sid("transaction", r["id"]), "bank_account_id": bank_ids[r["folio"]], "posted_on": r["date"],
                             "seq": r["sequence"], "description": r["description"], "amount": (d - w) / 100,
                             "balance": None if r["balance"] is None else cents(r["balance"]) / 100,
                             "interest": abs(cents(r["interest"])) / 100 if loan and r["interest"] else None,
                             "capital": w / 100 if loan and w else None,
                             "entry_id": sid("entry", r["entry_id"]) if r["entry_id"] in entry_set else None,
                             "ignored_at": None, "file": f"brique:{r['file_id']}", "note": None, "document_id": None, "page": None})
        if r["status"] == "categorized" and r["entry_id"] is None:
            anomalies.append({"kind": "categorized_without_entry", "date": r["date"], "account": r["folio"],
                              "detail": f"Ligne du {r['date']} ({r['folio']}) marquée classée dans Brique, sans écriture : reprise « à classer »."})

    def share(spec):
        if spec in (None, "equal_5"): return "all"
        if spec == "equal_4_rental": return "rented"
        if isinstance(spec, str) and spec.startswith("unit_"): return [{"unit": spec[5:], "percent": 100}]
        if isinstance(spec, list): return [{"unit": a["unitCode"], "percent": a["percent"]} for a in spec]
        anomalies.append({"kind": "rule_allocation", "detail": f"Répartition « {spec} » d'une règle inconnue : remplacée par tous les logements."})
        return "all"
    rules = []
    for r in q("select id, name, pattern, match_type, entry_template, priority, active from categorization_rules order by priority, id"):
        t = json.loads(r["entry_template"])
        if t["type"] == "loyer": template = {"kind": "rent", "unit": t["unit"], "account": t["credit"], "prepaid": t.get("overpaymentAccount") or "2210"}
        elif t["type"] == "expense": template = {"account": t["debit"], "allocation": share(t.get("allocation"))}
        elif t["type"] == "mortgage": template = {"kind": "mortgage", "interest": t["debitInterest"], "capital": t["debitCapital"], "allocation": share(t.get("interestAllocation"))}
        else: template = {"account": t["credit"] if t["debit"] in bank_ledger else t["debit"]}
        rules.append({"id": sid("rule", r["id"]), "building_id": building_id, "name": r["name"], "pattern": r["pattern"],
                      "match": r["match_type"], "template": template, "priority": r["priority"], "active": bool(r["active"]), "note": None})

    # Renting: the tenants (one name), the leases (their tenants, the main contact first). What is owed is read from
    # the books in Hestia: Brique's rent_payments (mostly flags without amounts) are not carried over.
    tenants = [{"id": sid("tenant", r["id"]), "building_id": building_id, "name": f"{r['first_name']} {r['last_name']}".strip(),
                "phone": r["phone"], "email": r["email"], "bank_pattern": r["bank_pattern"], "active": bool(r["active"]), "note": r["notes"]}
               for r in q("select * from tenants order by id")]
    who = {}
    for r in q("select lease_id, tenant_id from lease_tenants order by is_primary desc, id"):
        who.setdefault(r["lease_id"], []).append(sid("tenant", r["tenant_id"]))
    code_of = {r["id"]: r["code"] for r in q("select id, code from units")}
    leases = []
    for r in q("select * from leases order by start_date, id"):
        code = code_of.get(r["unit_id"]) or r["unit"]
        if code not in unit_ids:
            anomalies.append({"kind": "lease_without_unit", "date": r["start_date"], "detail": f"Bail du {r['start_date']} sur le logement {code}, inconnu : laissé de côté."})
            continue
        ids = who.get(r["id"]) or [sid("tenant", r["tenant_id"])]
        main = sid("tenant", r["tenant_id"])
        ids = [main] + [i for i in ids if i != main]
        leases.append({"id": sid("lease", r["id"]), "building_id": building_id, "unit_id": unit_ids[code], "tenant_ids": ids,
                       "start_date": r["start_date"], "end_date": r["end_date"], "monthly_rent": cents(r["monthly_rent"]) / 100,
                       "kind": r["type"] if r["type"] in ("initial", "renouvellement", "cession", "nouveau") else "renouvellement",
                       "previous_id": sid("lease", r["previous_lease_id"]) if r["previous_lease_id"] else None,
                       "terminated_on": r["terminated_at"], "termination_reason": r["termination_reason"],
                       "conditions": r["conditions"], "note": None})

    # Suppliers, works, bills (their lines in one row, like an entry) and their payments. A bill "au comptant" paid
    # before Hestia usually has no entry of its own: the statement line's entry recorded the expense. Its payment keeps
    # the link Brique had (statement line, entry) or none; nothing is invented.
    suppliers, seen = [], set()
    for r in q("select * from suppliers order by id"):
        name = r["name"].strip()
        if name.lower() in seen:  # Hestia wants the names apart, whatever the case
            anomalies.append({"kind": "supplier_duplicate", "detail": f"Deux fournisseurs nommés « {name} » : le second devient « {name} ({r['id']}) »."})
            name = f"{name} ({r['id']})"
        seen.add(name.lower())
        suppliers.append({"id": sid("supplier", r["id"]), "building_id": building_id, "name": name,
                          "contact": r["contact_name"], "phone": r["phone"], "email": r["email"], "address": r["address"], "bank_pattern": r["bank_pattern"],
                          "default_account": r["default_account_code"], "has_bills": bool(r["has_bills"]), "active": bool(r["active"]), "note": r["notes"]})
    projects = []
    for r in q("select * from projects order by id"):
        projects.append({"id": sid("project", r["id"]), "building_id": building_id, "name": r["name"], "contractor": r["contractor"],
                         "status": r["status"] if r["status"] in ("en_cours", "termine", "annule") else "en_cours",
                         "classification": r["classification"] if r["classification"] in ("reparation", "amelioration", "capital") else "reparation",
                         "cca_class": r["dpa_category"], "fiscal_year": r["fiscal_year"], "account": None,
                         "budget": None if r["budget"] is None else cents(r["budget"]) / 100, "cost": None if r["actual_cost"] is None else cents(r["actual_cost"]) / 100,
                         "start_date": r["start_date"], "end_date": r["end_date"], "note": r["notes"]})
        if r["classification"] == "capital" and not r["dpa_category"]:
            anomalies.append({"kind": "project_without_class", "detail": f"Travaux « {r['name']} » ({r['fiscal_year']}) en immobilisation sans catégorie de DPA : à choisir."})
    # The DPA classes the works use. Brique kept no balance (FNACC) nor claims: they start empty, to fill in from the tax returns.
    cca = []
    for r in q("select dpa_category code, min(fiscal_year) y from projects where dpa_category is not null group by 1 order by 1"):
        c = {"cl1": ("Classe 1 : bâtiments (après 1987)", 0.04), "cl3": ("Classe 3 : bâtiments (avant 1988)", 0.05), "cl6": ("Classe 6 : bâtiments de bois, clôtures", 0.1),
             "cl8": ("Classe 8 : matériel, appareils", 0.2), "cl10": ("Classe 10 : véhicules", 0.3), "cl17": ("Classe 17 : stationnement, asphalte", 0.08)}.get(r["code"])
        if not c:
            anomalies.append({"kind": "cca_class_unknown", "detail": f"Catégorie de DPA « {r['code']} » inconnue : laissée de côté."})
            continue
        cca.append({"id": sid("cca", r["code"]), "building_id": building_id, "code": r["code"], "label": c[0], "rate": c[1], "start_year": r["y"] or 2021,
                    "opening_ucc": 0, "claims": {}, "note": "Créée à la reprise : la FNACC de départ et la DPA demandée chaque année sont à inscrire (Brique ne les gardait pas)."})
    if cca:
        anomalies.append({"kind": "cca_to_complete", "detail": "DPA : Brique ne gardait ni la FNACC ni la DPA demandée. Les catégories sont créées vides, à compléter avec les déclarations."})
    line_alloc = {}
    for r in q("select bill_line_id, unit_code, percent from bill_line_allocations order by id"):
        line_alloc.setdefault(r["bill_line_id"], []).append({"unit": r["unit_code"], "percent": r["percent"]})
    rnd = lambda c: int(math.floor(c + 0.5))  # cents, half up, as Hestia rounds
    bills, bill_ids = [], {}
    for r in q("select * from bills order by issue_date, id"):
        lines, sub, gst, qst = [], 0, 0, 0
        for l in q("select l.*, a.code, a.allocatable from bill_lines l join accounts a on a.id = l.account_id where l.bill_id = ? order by l.id", r["id"]):
            line = {"description": l["description"], "quantity": l["quantity"], "unit_price": l["unit_price"], "gst": bool(l["gst"]), "qst": bool(l["qst"]), "account": l["code"]}
            if l["gst_rate"] != 0.05: line["gst_rate"] = l["gst_rate"]
            if l["qst_rate"] != 0.09975: line["qst_rate"] = l["qst_rate"]
            al = line_alloc.get(l["id"])
            if l["allocatable"]: line["allocation"] = al or "all"
            elif al: anomalies.append({"kind": "bill_allocation_on_neutral_account", "date": r["issue_date"], "account": l["code"],
                                       "detail": f"Facture du {r['issue_date']} : répartition par logement sur le compte {l['code']}, qui ne se répartit pas : retirée."})
            c = rnd(l["quantity"] * l["unit_price"] * 100)
            g, v = (rnd(c * l["gst_rate"]) if l["gst"] else 0), (rnd(c * l["qst_rate"]) if l["qst"] else 0)
            sub, gst, qst = sub + c, gst + g, qst + v
            lines.append(line)
        if (sub, gst, qst) != (cents(r["subtotal"]), cents(r["tax_gst"]), cents(r["tax_qst"])):
            anomalies.append({"kind": "bill_taxes", "date": r["issue_date"], "detail": f"Facture du {r['issue_date']} : Brique dit {r['total']:.2f} $, ses lignes recalculées font {(sub + gst + qst) / 100:.2f} $. Les lignes font foi."})
        mode = "accrual" if r["accounting_mode"] == "accrual" else "cash"
        bill_ids[r["id"]] = sid("bill", r["id"])
        bills.append({"id": bill_ids[r["id"]], "building_id": building_id, "supplier_id": sid("supplier", r["supplier_id"]), "number": r["invoice_number"],
                      "issued_on": r["issue_date"], "due_on": r["due_date"], "project_id": sid("project", r["project_id"]) if r["project_id"] else None,
                      "lines": lines, "subtotal": sub / 100, "gst": gst / 100, "qst": qst / 100, "total": (sub + gst + qst) / 100, "mode": mode,
                      "entry_id": sid("entry", r["entry_id"]) if mode == "accrual" and r["entry_id"] in entry_set else None,
                      "document_url": None, "note": r["notes"]})
        if mode == "accrual" and r["entry_id"] not in entry_set:
            anomalies.append({"kind": "accrual_bill_without_entry", "date": r["issue_date"], "detail": f"Facture du {r['issue_date']} aux fournisseurs sans écriture dans Brique."})
    tx_set = {t["id"] for t in transactions}
    payments = []
    for r in q("select * from bill_payments order by payment_date, id"):
        tx = sid("transaction", r["bank_transaction_id"]) if r["bank_transaction_id"] else None
        payments.append({"id": sid("bill_payment", r["id"]), "bill_id": bill_ids[r["bill_id"]], "paid_on": r["payment_date"], "amount": cents(r["amount"]) / 100,
                         "method": r["method"] if r["method"] in ("interac", "check", "eft", "cash", "card", "other", "contrib_conjointes") else "other",
                         "bank_transaction_id": tx if tx in tx_set else None, "entry_id": sid("entry", r["entry_id"]) if r["entry_id"] in entry_set else None, "note": r["notes"]})
    loose = sum(1 for p in payments if not p["entry_id"])
    if loose:
        anomalies.append({"kind": "payments_without_entry", "detail": f"{loose} paiements de factures sans écriture liée dans Brique (la dépense est passée par la ligne de relevé, ou pas du tout) : à rapprocher à l'étape 8."})
    # The mortgage's rates: Brique's interest_rates (percents), with the loan from its periods
    loan_of = {r["start_date"]: r for r in q("select start_date, loan_ref, weekly_payment from mortgage_periods")}
    rates = []
    for r in q("select * from interest_rates order by start_date"):
        m = loan_of.get(r["start_date"])
        rates.append({"id": sid("rate", r["id"]), "building_id": building_id, "loan": (m["loan_ref"] if m else None) or "PR1", "start_date": r["start_date"],
                      "prime_rate": r["prime_rate"], "discount": r["discount"], "rate": r["effective_rate"],
                      "payment": cents(m["weekly_payment"]) / 100 if m and m["weekly_payment"] else None,
                      "frequency": "hebdomadaire" if m and m["weekly_payment"] else None, "note": None})

    # The TAL: cases, parties, documents (the link Brique kept; its uploaded files stay on the laptop), reminders
    cases, case_ids = [], {}
    for r in q("select * from tal_cases order by id"):
        if r["unit"] not in unit_ids:
            anomalies.append({"kind": "tal_case_without_unit", "detail": f"Dossier du TAL ({r['fixation_year']}) sur un logement inconnu : laissé de côté."})
            continue
        case_ids[r["id"]] = sid("tal_case", r["id"])
        cases.append({"id": case_ids[r["id"]], "building_id": building_id, "unit_id": unit_ids[r["unit"]], "case_number": r["case_number"],
                      "fixation_year": r["fixation_year"], "kind": r["type"] if r["type"] in ("fixation", "non_paiement", "reprise", "autre") else "autre",
                      "status": r["status"] if r["status"] in ("en_cours", "regle", "decide", "abandonne") else "en_cours",
                      "hearing_on": r["audience_date"], "tal_url": r["tal_folder_url"], "note": r["notes"]})
    tenant_set = {t["id"] for t in tenants}
    parties = [{"id": sid("tal_party", r["id"]), "case_id": case_ids[r["case_id"]], "role": r["role"] if r["role"] in ("demandeur", "defendeur") else "defendeur",
                "name": r["name"], "tenant_id": sid("tenant", r["tenant_id"]) if r["tenant_id"] and sid("tenant", r["tenant_id"]) in tenant_set else None, "contact": r["contact"]}
               for r in q("select * from tal_parties order by id") if r["case_id"] in case_ids]
    pick = lambda v, ok, default: v if v in ok else default
    documents = [{"id": sid("tal_document", r["id"]), "case_id": case_ids[r["case_id"]], "category": r["category"], "direction": pick(r["direction"], ("envoye", "recu"), "envoye"),
                  "party_id": sid("tal_party", r["party_id"]) if r["party_id"] else None, "title": r["title"], "doc_date": r["doc_date"], "signatory": r["signataire"],
                  "signed": pick(r["signed"], ("na", "signe", "non"), "na"), "signed_on": r["signed_date"], "tal_status": pick(r["tal_status"], ("na", "transmis", "accepte", "rejete"), "na"),
                  "transmitted_on": r["tal_transmitted_date"], "tal_url": r["tal_url"], "document_url": r["external_url"], "note": r["notes"]}
                 for r in q("select * from tal_documents order by id") if r["case_id"] in case_ids]
    reminders = [{"id": sid("tal_reminder", r["id"]), "case_id": case_ids[r["case_id"]], "due_on": r["due_date"], "description": r["description"],
                  "done_on": r["due_date"] if r["status"] != "a_faire" else None, "note": r["notes"]}
                 for r in q("select * from tal_reminders order by id") if r["case_id"] in case_ids]

    # The documents: Brique's files, described (and copied if a folder is given); the app sends them afterwards
    data_dir = os.path.dirname(os.path.abspath(db_path))
    docs, doc_by_sha = [], {}
    if pieces_dir:
        os.makedirs(pieces_dir, exist_ok=True)

    def document(path, kind, title, **links):
        if not os.path.isfile(path):
            anomalies.append({"kind": "document_missing", "detail": f"{title} : fichier introuvable dans Brique ({os.path.basename(path)}), pas repris."})
            return None
        size = os.path.getsize(path)
        if not size or size > MAX_SIZE:
            anomalies.append({"kind": "document_size", "detail": f"{title} : fichier vide ou de plus de 50 Mo, pas repris."})
            return None
        with open(path, "rb") as f:
            sha = hashlib.sha256(f.read()).hexdigest()
        if sha in doc_by_sha:  # the same file twice: one document
            d = doc_by_sha[sha]
            for k, v in links.items():
                d[k] = d.get(k) or v
            return d["id"]
        name = os.path.basename(path)
        if pieces_dir:
            shutil.copyfile(path, os.path.join(pieces_dir, name))
        d = {"id": sid("document", sha), "building_id": building_id, "kind": kind, "title": title, "file_name": name,
             "mime": MIME.get(os.path.splitext(name)[1].lower(), "application/octet-stream"), "size": size, "sha256": sha,
             "storage_path": f"{building_id}/{sha}", "uploaded_at": None, "page_count": None, "doc_date": None, "period_start": None, "period_end": None,
             "bill_id": None, "tal_document_id": None, "lease_id": None, "note": "Repris de Brique", **links}
        docs.append(d)
        doc_by_sha[sha] = d
        return d["id"]

    by_tx = {t["id"]: t for t in transactions}
    unpaged = 0
    for r in q("select id, renamed_name, period from imported_files order by period, id"):
        y, m = int(r["period"][:4]), int(r["period"][5:7])
        last = (datetime(y + (m == 12), m % 12 + 1, 1) - datetime(y, m, 1)).days
        path = os.path.join(data_dir, "statements", r["period"][:4], r["renamed_name"])
        doc_id = document(path, "releve", f"Relevé {r['period']}", period_start=f"{r['period']}-01", period_end=f"{r['period']}-{last:02d}", doc_date=f"{r['period']}-{last:02d}")
        if not doc_id:
            continue
        pages = pdf_pages(path) if path.lower().endswith(".pdf") else None
        if pages:
            doc_by_sha[next(s for s, d in doc_by_sha.items() if d["id"] == doc_id)]["page_count"] = len(pages)
        for t in q("select id, withdrawal, deposit, balance from imported_transactions where file_id = ?", r["id"]):
            tx = by_tx.get(sid("transaction", t["id"]))
            if not tx:
                continue
            tx["document_id"] = doc_id
            tx["page"] = page_of(pages, t["withdrawal"] or t["deposit"], t["balance"])
            unpaged += tx["page"] is None
    if unpaged:
        anomalies.append({"kind": "statement_page", "detail": f"{unpaged} lignes de relevé sans page trouvée dans leur PDF : elles ouvrent le relevé à sa première page."})
    for r in q("select b.id, b.issue_date, b.invoice_number, b.document_path, s.name from bills b join suppliers s on s.id = b.supplier_id where b.document_path is not null"):
        document(os.path.join(data_dir, "bills", r["document_path"]), "facture", f"Facture {r['name']}{' n° ' + r['invoice_number'] if r['invoice_number'] else ''}",
                 bill_id=bill_ids.get(r["id"]), doc_date=r["issue_date"])
    tal_titles = {d["id"]: d for d in documents}
    for r in q("select document_id, stored_name, original_name from tal_document_versions where is_current order by id"):
        td = tal_titles.get(sid("tal_document", r["document_id"]))
        if td:
            document(os.path.join(data_dir, "tal-documents", r["stored_name"]), "tal", td["title"], tal_document_id=td["id"], doc_date=td["doc_date"])

    # The analysis: the building's valuations, and the economic rent of the family's own unit
    valuations = [{"id": sid("valuation", r["id"]), "building_id": building_id, "kind": pick(r["kind"], ("externe", "municipale"), "autre"),
                   "valued_on": r["valuation_date"], "value": cents(r["value"]) / 100, "source_date": r["source_date"], "appraiser": r["appraiser"], "note": r["notes"]}
                  for r in q("select * from property_valuations order by valuation_date") if r["value"] > 0]
    owner_rents = []
    for r in q("select * from owner_economic_rents order by start_date"):
        if r["unit"] not in unit_ids:
            anomalies.append({"kind": "owner_rent_without_unit", "detail": f"Loyer économique du {r['start_date']} sur un logement inconnu : laissé de côté."})
            continue
        owner_rents.append({"id": sid("owner_rent", r["id"]), "building_id": building_id, "unit_id": unit_ids[r["unit"]], "start_date": r["start_date"],
                            "end_date": r["end_date"] if r["end_date"] and r["end_date"] >= r["start_date"] else None,
                            "monthly_rent": cents(r["monthly_rent"]) / 100, "note": r["notes"]})

    # Brique's figures, from its own tables: balances at each year end, and each year's income statement
    years = [int(y[0]) for y in q("select distinct substr(date, 1, 4) from journal_entries order by 1")]
    controls = []
    for y in years:
        end = f"{y}-12-31"
        bal = {}
        for r in q("""select a.code, a.type, sum(l.debit) d, sum(l.credit) c from journal_lines l join journal_entries e on e.id = l.entry_id
                      join accounts a on a.id = l.account_id where e.date <= ? group by a.code, a.type""", end):
            v = cents(r["d"]) - cents(r["c"])
            bal[r["code"]] = (v if r["type"] in NATURAL_DEBIT else -v) / 100
        er = {"revenue": 0, "expenses": 0, "personal_revenue": 0, "personal_expenses": 0}
        for r in q("""select a.type, sum(l.debit) d, sum(l.credit) c from journal_lines l join journal_entries e on e.id = l.entry_id
                      join accounts a on a.id = l.account_id where e.date between ? and ? and a.type in ('revenu', 'depense') group by a.type""", f"{y}-01-01", end):
            if r["type"] == "revenu": er["revenue"] = (cents(r["c"]) - cents(r["d"])) / 100
            else: er["expenses"] = (cents(r["d"]) - cents(r["c"])) / 100
        for r in q("""select a.type, sum(x.amount) s from journal_line_allocations x join journal_lines l on l.id = x.journal_line_id
                      join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
                      where e.date between ? and ? and x.unit_code = ? and a.type in ('revenu', 'depense') group by a.type""", f"{y}-01-01", end, owner):
            # Brique's amounts are signed like the line (+ debit, - credit)
            if r["type"] == "revenu": er["personal_revenue"] = -cents(r["s"]) / 100
            else: er["personal_expenses"] = cents(r["s"]) / 100
        controls.append({"year": y, "end": end, "balances": bal, **er})

    out = {"format": "brique-export/7", "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "building": building, "units": units, "accounts": accounts, "entries": entries,
           "bank_accounts": banks, "bank_transactions": transactions, "bank_rules": rules, "tenants": tenants, "leases": leases,
           "suppliers": suppliers, "capital_projects": projects, "bills": bills, "bill_payments": payments, "cca_classes": cca, "mortgage_rates": rates,
           "tal_cases": cases, "tal_parties": parties, "tal_documents": documents, "tal_reminders": reminders,
           "property_valuations": valuations, "owner_rents": owner_rents, "documents": docs,
           "controls": controls, "anomalies": anomalies,
           "counts": {"units": len(units), "accounts": len(accounts), "entries": len(entries), "bank_accounts": len(banks),
                      "bank_transactions": len(transactions), "bank_rules": len(rules), "tenants": len(tenants), "leases": len(leases),
                      "suppliers": len(suppliers), "capital_projects": len(projects), "bills": len(bills), "bill_payments": len(payments),
                      "cca_classes": len(cca), "mortgage_rates": len(rates),
                      "tal_cases": len(cases), "tal_parties": len(parties), "tal_documents": len(documents), "tal_reminders": len(reminders),
                      "property_valuations": len(valuations), "owner_rents": len(owner_rents), "documents": len(docs),
                      "document_bytes": sum(d["size"] for d in docs)}}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(json.dumps({"counts": out["counts"], "years": years, "anomalies": len(anomalies)}))


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(*sys.argv[1:])
