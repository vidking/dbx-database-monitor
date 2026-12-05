-- lab_monitor sees every session; lab_limited shows the restricted-user path.
CREATE ROLE lab_monitor LOGIN PASSWORD 'lab_only_password';
GRANT pg_monitor TO lab_monitor;
CREATE ROLE lab_limited LOGIN PASSWORD 'lab_only_password';

CREATE TABLE accounts (id int PRIMARY KEY, balance numeric NOT NULL);
INSERT INTO accounts SELECT g, 100 FROM generate_series(1, 100) g;

-- Present so that query analytics can be exercised; the plugin never creates it.
CREATE EXTENSION pg_stat_statements;
