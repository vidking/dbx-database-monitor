# Allows the lab standby to stream from the lab primary.
# md5 also accepts SCRAM-stored passwords, the default from PostgreSQL 14.
echo "host replication all all md5" >> "$PGDATA/pg_hba.conf"
