#!/usr/bin/env python3
"""Exports the books of Brique (the family's former local accounting app, SQLite) into one JSON file that Hestia imports
in the app (Immeuble › Reprendre les données de Brique), signed in with both factors: nothing goes through a server
key, and the data never enters this repository.

    python3 scripts/brique-export.py <path to brique.db> <output.json>

Standard library only. Every row gets a stable id (uuid5 of Brique's table and id): importing twice updates, never
duplicates. The file also carries Brique's own figures, computed here straight from its tables (balances at each year
end, income statement per year), so that Hestia can check, after the import, that its reports say the same.
Anything that does not fit Hestia's rules is reported in `anomalies`, never silently changed.
"""
import json, sqlite3, sys, uuid
from datetime import datetime, timezone

NS = uuid.UUID("6f1c1e0a-3c55-4f7e-9d0b-6b0f2f0c4b1a")  # Hestia's namespace for ids coming from Brique
sid = lambda table, key: str(uuid.uuid5(NS, f"brique:{table}:{key}"))
cents = lambda x: int(round((x or 0) * 100))

SOURCES = {"import_csv": "bank", "import_pdf": "bank", "manual": "manual", "lease_auto": "rent", "lease_payment": "rent",
           "prepaid_application": "rent", "lease_adjustment": "rent", "bill_record": "bill", "bill_payment": "bill",
           "adjustment-er": "adjustment", "adjustment-final": "adjustment", "system": "adjustment"}
NATURAL_DEBIT = ("actif", "depense")


def main(db_path, out_path):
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
                             "ignored_at": None, "file": f"brique:{r['file_id']}", "note": None})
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

    out = {"format": "brique-export/3", "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "building": building, "units": units, "accounts": accounts, "entries": entries,
           "bank_accounts": banks, "bank_transactions": transactions, "bank_rules": rules, "tenants": tenants, "leases": leases,
           "controls": controls, "anomalies": anomalies,
           "counts": {"units": len(units), "accounts": len(accounts), "entries": len(entries), "bank_accounts": len(banks),
                      "bank_transactions": len(transactions), "bank_rules": len(rules), "tenants": len(tenants), "leases": len(leases)}}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(json.dumps({"counts": out["counts"], "years": years, "anomalies": len(anomalies)}))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
