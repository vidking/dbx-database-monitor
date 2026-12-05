#!/usr/bin/env python3
"""Adds lab connections to an ISOLATED DBX profile (DBX must be closed).

    seed.py <data dir> <name>:<db_type>:<profile>:<port>:<user>:<password>:<database> ...

It copies an existing lab connection of that profile as a template, so create one
connection in the isolated profile first. DBX encrypts the plain-text lab
password on its next start (a two-click migration screen). It refuses to touch a
default DBX profile. Relies on DBX 0.6.77's internal tables: test tooling only.
"""
import json
import os
import sqlite3
import sys
import uuid

data = os.path.realpath(sys.argv[1])
if "com.dbx.app" in data or not os.path.exists(os.path.join(data, ".lab-profile")):
    sys.exit("Refusing: not a lab profile (create <data dir>/.lab-profile in an isolated one)")
db = sqlite3.connect(os.path.join(data, "dbx.db"))
configs = [json.loads(row[0]) for row in db.execute("select config_json from connections")]
names = {config["name"] for config in configs}
template = next((c for c in configs if c["name"].startswith("lab-")), None)
if template is None:
    sys.exit("No lab- connection to use as a template")
added = 0
for spec in sys.argv[2:]:
    name, db_type, profile, port, user, password, database = spec.split(":")
    if not name.startswith(("lab-", "perf-")) or name in names:
        continue
    config = dict(template)
    config.update(id=str(uuid.uuid4()), name=name, db_type=db_type, driver_profile=profile, driver_label=profile,
                  host="127.0.0.1", port=int(port), username=user, password=password, database=database or None, ssl=False)
    db.execute("insert into connections values(?,?)", (config["id"], json.dumps(config)))
    added += 1
db.commit()
print(f"added {added}")
