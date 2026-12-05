# Nummus — Portfolio tracker

Aplicación web para tener una vista privada y consolidada de tus inversiones. Organiza los activos en carteras por estrategia, registra compras, ventas y dividendos, y consulta el valor estimado de mercado y su evolución histórica.

## 1. Preparar la configuración

Si todavía no tienes un archivo `.env`, copia la plantilla:

```bash
cp .env.example .env
```

Edita `.env` y sustituye `POSTGRES_PASSWORD` y `SESSION_SECRET` por valores propios. Puedes generarlos con:

```bash
openssl rand -hex 24
openssl rand -hex 32
```

Usa el primer valor para `POSTGRES_PASSWORD` y el segundo para `SESSION_SECRET`. La aplicación requiere un `SESSION_SECRET` de al menos 32 caracteres. No compartas ni subas `.env` al repositorio; está excluido por `.gitignore`.

## 2. Arrancar la aplicación con Docker

Desde la raíz del proyecto:

```bash
docker compose up --build -d
```

Abre [http://localhost:8000](http://localhost:8000) y crea tu cuenta. Si cambias `APP_PORT` en `.env`, usa ese puerto en la URL.

Si los servicios ya estaban levantados antes de añadir la publicación del puerto PostgreSQL, aplica la configuración con:

```bash
docker compose up -d
```

La base de datos queda publicada únicamente en `127.0.0.1` (tu propio equipo), no en otras interfaces de red.

Para consultar los logs:

```bash
docker compose logs -f web
```

Para detener los contenedores sin borrar la base de datos:

```bash
docker compose down
```

PostgreSQL guarda los datos en el volumen Docker `portfolio_db`. **No uses `docker compose down -v` salvo que quieras borrar también los datos persistidos.**

## 3. Conectarse a PostgreSQL y consultar los datos

Con los contenedores arrancados, puedes conectar una herramienta de base de datos (DBeaver, pgAdmin, DataGrip) con estos valores. Los valores indicados son los de `.env.example`; si personalizaste `.env`, usa los tuyos:

| Campo | Valor predeterminado |
| --- | --- |
| Host | `127.0.0.1` |
| Puerto | `5432` (`POSTGRES_PORT`) |
| Base de datos | `portfolio` (`POSTGRES_DB`) |
| Usuario | `portfolio` (`POSTGRES_USER`) |
| Contraseña | `change-me` (`POSTGRES_PASSWORD`) |
| Cadena de conexión | `postgresql://portfolio:change-me@127.0.0.1:5432/portfolio` |

Para conectar desde una terminal con `psql` instalado en el host, ejecuta:

```bash
psql -h 127.0.0.1 -p 5432 -U portfolio -d portfolio
```

`psql` pedirá la contraseña. Si cambiaste `POSTGRES_PORT`, `POSTGRES_DB` o `POSTGRES_USER` en `.env`, actualiza esos valores en el comando y en tu cliente gráfico. Si el puerto `5432` ya está ocupado, configura `POSTGRES_PORT=5433` en `.env` y conecta al puerto `5433`.

También puedes abrir `psql` directamente dentro del contenedor, sin instalar un cliente:

```bash
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Este comando usa el usuario y el nombre de base de datos definidos en `.env`. Una vez dentro de `psql`, puedes listar las tablas:

```sql
\dt
```

Las tablas principales son `users`, `portfolios`, `transactions` y `dividends`. Ejemplos de consultas:

```sql
SELECT id, email, created_at FROM users;
SELECT id, user_id, name, strategy, currency FROM portfolios;
SELECT user_id, portfolio_id, ticker, side, bank, quantity, price, traded_at
FROM transactions
ORDER BY traded_at DESC;
SELECT user_id, portfolio_id, ticker, amount, paid_at, notes
FROM dividends
ORDER BY paid_at DESC;
```

Sal de la consola con `\q`. Las contraseñas de los usuarios se guardan como hashes Argon2id en `password_hash`, no en texto claro; evita consultar o compartir ese campo.

> **Si la contraseña no coincide:** PostgreSQL solo aplica `POSTGRES_PASSWORD` cuando inicializa por primera vez el volumen. Cambiar `.env` después no cambia automáticamente la contraseña guardada en la base de datos. Conéctate mediante `docker compose exec` usando la contraseña actual y ejecuta `ALTER ROLE portfolio WITH PASSWORD 'tu_nueva_password';` (sustituye `portfolio` si cambiaste `POSTGRES_USER`). Actualiza también `POSTGRES_PASSWORD` en `.env` con el mismo valor y recrea el servicio web con `docker compose up -d --force-recreate web`. No borres el volumen para cambiar una contraseña: perderías todos los datos.

## Funcionalidades

- Registro e inicio de sesión con contraseñas de al menos 8 caracteres; las contraseñas se almacenan con hash Argon2id y nunca en texto claro.
- Carteras independientes por usuario, con su estrategia (por ejemplo, largo plazo, dividendos o fondos de acumulación).
- Eliminación de carteras con confirmación; al borrarlas también se eliminan sus movimientos y dividendos asociados.
- Eliminación de posiciones por cartera con confirmación; borra sus movimientos y dividendos, sin afectar a otras carteras.
- Registro de compras y ventas, con clasificación de cada ticker como acción, ETF, fondo o alternativo, precio medio ponderado de compra, posiciones abiertas y validación de unidades disponibles al vender.
- Cada movimiento registra uno de estos bancos: ING, MyInvestor, DEGIRO, Interactive Brokers, BBVA, Kutxabank, Trade Republic, Cobas, Revolut o Indexa Capital.
- Los dividendos solo se pueden registrar para un ticker con una posición abierta en la cartera elegida.
- La página de movimientos reúne compras, ventas y dividendos, con filtros por ticker, cartera y tipo, una línea temporal sobre el calendario mensual navegable y detalles por día. La cronología muestra diez fechas por página y permite avanzar con flechas; desde ahí se registran compras/ventas y dividendos.
- La página de dividendos incluye una línea temporal agrupada por fecha, un calendario mensual navegable con los importes y detalles de cada cobro, y filtros compartidos por ticker y cartera.
- El botón global «Resumen» muestra siempre todas las carteras; el submenú de cada cartera tiene accesos separados a su resumen y a sus posiciones. Al seleccionar una cartera, sus movimientos y dividendos quedan limitados a ella.
- Resumen con gráficos simultáneos por tipo de activo y ticker; en la vista global también muestra la distribución por tipo de cartera. Al seleccionar una cartera, los gráficos se limitan a ella. Incluye evolución histórica estimada e historial filtrable de movimientos y dividendos.
- Indicador de carga durante la comprobación de sesión y mientras se consultan los datos del resumen, movimientos, dividendos e histórico de cartera.
- El resumen global incluye la evolución histórica estimada del patrimonio sumando las carteras del usuario, con periodos de 1, 3 y 6 meses, 1 año, YTD, desde el inicio o personalizados y desglose por tipo de activo, ticker o cartera. Al desglosar en varias series, se pueden activar individualmente o seleccionar todas; el resumen de cada cartera muestra su evolución individual.
- La vista de posiciones permite ordenar por nombre, valor actual y revalorización en euros o porcentaje. Muestra precio medio, precio/valor actual y revalorización por posición y por compra; cada compra se puede editar o borrar, siempre que las operaciones posteriores sigan siendo válidas.
- La aplicación incluye un favicon SVG para la pestaña del navegador.
- Los nombres de los activos se consultan en Yahoo Finance y se muestran junto a sus tickers en los gráficos, las posiciones, los movimientos y los dividendos. Se guardan en PostgreSQL para conservarlos si Yahoo Finance falla; si nunca se pudo obtener el nombre, se conserva el ticker y se indica que no está disponible.
- Los donuts permiten alternar entre importes y porcentajes; el tema oscuro puede activarse desde la página y se recuerda en el navegador.
- Línea temporal de movimientos con intervalos predefinidos o personalizados y detalle emergente al pasar el cursor.
- Detalle de cartera con el coste de las posiciones abiertas, su precio y valor de mercado actuales, y la rentabilidad no realizada estimada.
- Vista de posiciones por cartera, con coste medio, precio/valor actual y revalorización para cada posición; el historial desplegable desglosa estos datos por compra y muestra las unidades abiertas atribuidas a cada compra.
- Cotizaciones e históricos consultados con `yfinance`; las cotizaciones recientes se almacenan en memoria durante cinco minutos y la última cotización válida y los precios históricos diarios se conservan en PostgreSQL para usarlos si Yahoo Finance no responde. Los nombres de los activos se guardan en PostgreSQL y se actualizan como máximo una vez al día; si Yahoo Finance limita las consultas, se conservan los nombres guardados y se pausa la consulta durante quince minutos. Los precios de mercado en otras divisas se convierten a EUR con tipos de cambio de Yahoo Finance.

Introduce precios de compra y dividendos en EUR. Los precios dependen de la disponibilidad de Yahoo Finance, pueden tener retraso o no estar disponibles para ciertos símbolos, y las consultas pueden limitarse temporalmente. El valor de cartera suma las posiciones abiertas a precio de mercado; no incluye efectivo ni impuestos. La serie histórica es una estimación con precios de cierre ajustados y operaciones registradas, no un extracto contable.

El dinero invertido en el detalle de una cartera es la cantidad que aún mantienes de cada activo multiplicada por su precio medio ponderado de compra; una venta reduce ese coste junto con las unidades. El detalle muestra la revalorización frente al coste de compra y la rentabilidad acumulada al sumar los dividendos registrados. Ambas incluyen importe y porcentaje; la primera usa el coste de las posiciones cotizadas y la segunda el coste de las posiciones abiertas. No incluyen ganancias o pérdidas ya realizadas por ventas. Si falta alguna cotización, la revalorización se calcula parcialmente solo con las posiciones cotizadas y se indica en pantalla; si no hay ninguna cotización disponible, la revalorización queda como desconocida.

## Configuración

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL` | URL SQLAlchemy. Docker Compose la construye a partir de las variables PostgreSQL. |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Base de datos y usuario PostgreSQL. |
| `POSTGRES_PORT` | Puerto de PostgreSQL publicado solo en localhost (por defecto `5432`). |
| `SESSION_SECRET` | Secreto para firmar las cookies de sesión. Debe ser largo, aleatorio y privado. |
| `COOKIE_SECURE` | Activa cookies HTTPS-only. Usa `true` en despliegues HTTPS. |
| `APP_PORT` | Puerto local publicado por Docker Compose (por defecto `8000`). |

El esquema de base de datos se crea automáticamente al arrancar. Al iniciar, también se añade de forma idempotente la columna `transactions.bank` en bases de datos existentes, conservando las operaciones previas con el valor vacío. Antes de desplegar detrás de HTTPS, configura `COOKIE_SECURE=true` y usa un proxy inverso que termine TLS.
