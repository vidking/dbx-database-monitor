# Database Monitor para DBX

[English](README.md)

Un **Monitor de servidores** de solo lectura que funciona dentro de
[DBX](https://github.com/t8y2/dbx) Desktop y observa varios servidores a la vez
con las conexiones que ya tienes. No necesitas agentes, servidores, Docker ni
Node.js.

> **Estado: 0.3.0, versión preliminar.** Certificado a mano en DBX Desktop 0.6.77
> sobre Linux con servidores de laboratorio (no todos los motores). Windows y macOS no están probados y
> aún no está en DBX Store. Ver [resultados y límites](docs/TESTING.md).

## Funciones

- Un solo panel para muchas conexiones. Certificados dentro de DBX: PostgreSQL,
  MySQL, MariaDB, Percona Server, SQL Server, ClickHouse y SQLite. Verificados
  solo contra laboratorios: Oracle, DuckDB, TiDB, CockroachDB y OceanBase.
  Experimental y nunca ejecutado: Snowflake.
- Vista de salud con indicadores reales y diagnóstico de conexión.
- Lista de procesos consolidada: filtros, orden, columnas, fijado, detalle con
  bloqueos y exportación a CSV y JSON.
- Comparación de variables y estado, con diferencias y tasas.
- Vistas por servidor: resumen, sesiones, transacciones, bloqueos y árbol de
  bloqueos, eventos de espera; en MySQL y MariaDB además InnoDB, analítica de
  consultas, eventos programados y replicación.
- Línea de tiempo construida a partir de muestras, con filtros y exportación.
- Un servidor lento, cerrado o denegado no detiene a los demás.

## Uso

1. [Instala](docs/INSTALL.md) el `.dbxp`.
2. Abre tus conexiones en DBX y luego **Monitor de servidores**.
3. Marca las conexiones, pulsa **Iniciar monitoreo** y permite el acceso de
   lectura cuando DBX lo pida.

**Linux:** DBX necesita el paquete `zenity` para mostrar ese diálogo. Sin él, el
acceso se deniega sin preguntar.

## Seguridad

- Solo `SELECT` y `SHOW`, y DBX lo vuelve a comprobar. No puede cancelar
  consultas, terminar sesiones ni cambiar variables.
- Usa las conexiones de DBX: no ve credenciales, no abre conexiones y no hace
  peticiones de red. Sin telemetría.
- No consulta nada hasta que inicias el monitoreo.
- Los literales SQL y las variables sensibles se muestran enmascarados.
- Solo guarda preferencias (favoritos, grupos, intervalo y columnas). Nunca
  datos, SQL ni estado de permisos: el acceso lo decide DBX.

Funciona por **muestreo**: una sentencia más corta que el intervalo puede no
verse. No es una auditoría.

## Más información (en inglés)

[Instalación](docs/INSTALL.md) · [Solución de problemas](docs/TROUBLESHOOTING.md)
· [Compatibilidad](docs/COMPATIBILITY.md) ·
[Paridad con Navicat](docs/NAVICAT_PARITY.md) · [Pruebas](docs/TESTING.md)

Licencia MIT. Sin afiliación con DBX, PremiumSoft ni Navicat.
