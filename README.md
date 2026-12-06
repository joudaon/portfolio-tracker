# Nummus

Portfolio tracker personal para organizar inversiones en varias carteras, registrar compras, ventas y dividendos, y seguir su valoración y evolución.

> **Estado del proyecto:** aplicación web funcional para uso personal. Las cotizaciones proceden de Yahoo Finance y pueden tener retraso o no estar disponibles para algunos símbolos.

## Captura de pantalla

![Página de bienvenida de Nummus](docs/screenshots/welcome.png)

La tarjeta de cartera de la portada es una vista ilustrativa; no contiene datos de usuarios.

## Arquitectura

La aplicación se ejecuta como dos servicios Docker. FastAPI sirve tanto la interfaz estática como la API; PostgreSQL conserva los datos de usuario y la caché persistente de mercado.

```mermaid
flowchart LR
    browser["Navegador<br/>HTML · CSS · JavaScript<br/>Chart.js"]
    yahoo["Yahoo Finance<br/>vía yfinance"]
    cdn["CDN de Chart.js<br/>y fuentes web"]

    subgraph compose["Docker Compose"]
        web["Nummus web<br/>Python · FastAPI · Uvicorn<br/>SQLAlchemy"]
        db[("PostgreSQL 17<br/>datos de usuario<br/>y caché de mercado")]
    end

    browser <-->|"Interfaz y API JSON<br/>cookie de sesión"| web
    web <-->|"SQLAlchemy · psycopg"| db
    web <-->|"Cotizaciones · históricos<br/>nombres · divisas · fundamentales"| yahoo
    browser -.->|"recursos visuales"| cdn

    classDef client fill:#eff7e6,stroke:#8aaa5a,color:#26362a,stroke-width:1.5px
    classDef service fill:#eaf0f9,stroke:#7891b7,color:#24344a,stroke-width:1.5px
    classDef storage fill:#f4edf9,stroke:#a187b7,color:#392c46,stroke-width:1.5px
    classDef external fill:#fff3e5,stroke:#d69b55,color:#4b3824,stroke-width:1.5px
    class browser client
    class web service
    class db storage
    class yahoo,cdn external
```

### Flujo de una operación

1. El usuario inicia sesión y el navegador envía su cookie de sesión en las peticiones a la API.
2. FastAPI valida la sesión y limita cada lectura o cambio a los datos del usuario autenticado.
3. La lógica de cartera y contabilidad calcula posiciones, coste medio y rentabilidad; SQLAlchemy persiste los cambios en PostgreSQL.
4. Para valorar posiciones, el servicio consulta Yahoo Finance cuando corresponde y reutiliza la caché disponible si el proveedor no responde.
5. La API entrega los datos agregados al frontend para sus gráficos, tablas y calendarios.

### Componentes principales

| Ruta | Responsabilidad |
| --- | --- |
| `app/main.py` | Aplicación FastAPI, autenticación, control de acceso y endpoints HTTP. |
| `app/models.py` | Modelos SQLAlchemy y esquemas de entrada validados con Pydantic. |
| `app/database.py` | Motor y sesiones SQLAlchemy; creación de tablas y actualizaciones aditivas del esquema. |
| `app/services/accounting.py` | Secuencia de operaciones, unidades disponibles y cálculo de posiciones y coste medio ponderado. |
| `app/services/portfolio.py` | Agregación de posiciones, valor de mercado y rentabilidad por cartera. |
| `app/services/history.py` | Reconstrucción de series históricas a partir de operaciones y precios diarios. |
| `app/services/market_data.py` | Integración con yfinance, conversión a EUR y cachés de cotizaciones, históricos y nombres. |
| `app/templates/index.html` | Estructura de la aplicación y página de bienvenida. |
| `app/static/js/` | Interacción del frontend, gráficos, formularios, carteras y actividad. |
| `app/static/styles.css` | Estilos y adaptación a pantallas pequeñas. |

## Modelo de datos

```mermaid
erDiagram
    USERS ||--o{ PORTFOLIOS : owns
    USERS ||--o{ ASSETS : classifies
    USERS ||--o{ TRANSACTIONS : records
    USERS ||--o{ DIVIDENDS : records
    PORTFOLIOS ||--o{ TRANSACTIONS : contains
    PORTFOLIOS ||--o{ DIVIDENDS : receives

    USERS {
        int id PK
        string email UK
        string password_hash
        string theme_preference
    }
    PORTFOLIOS {
        int id PK
        int user_id FK
        string name
        string strategy
        string currency
    }
    ASSETS {
        int id PK
        int user_id FK
        string ticker
        string asset_type
    }
    TRANSACTIONS {
        int id PK
        int user_id FK
        int portfolio_id FK
        string ticker
        string side
        decimal quantity
        decimal price
        string target_ticker
        decimal target_quantity
        decimal transfer_value
        date traded_at
    }
    DIVIDENDS {
        int id PK
        int user_id FK
        int portfolio_id FK
        string ticker
        decimal amount
        date paid_at
    }
```

Las tablas `market_quotes`, `market_asset_names` y `market_price_history` guardan datos públicos de mercado por ticker, compartidos como caché y separados de los registros personales. Las carteras, operaciones y dividendos están asociados al usuario; las claves foráneas eliminan en cascada los datos dependientes al borrar su propietario o cartera.

## Funcionalidades

- Registro, inicio y cierre de sesión; cambio de contraseña y preferencia de tema.
- Contraseñas almacenadas como **hash Argon2id**, no como texto claro ni cifrado reversible.
- Carteras independientes por usuario, con estrategia predefinida o personalizada.
- Registro, edición y eliminación de compras y ventas, con banco conocido o nombre personalizado.
- Validación de ventas para impedir vender más unidades de las disponibles en esa secuencia de operaciones.
- Cálculo del precio medio ponderado de compra y unidades abiertas por ticker y cartera.
- Traspasos entre fondos sin registrarlos como ventas; se conservan las participaciones de origen/destino y el importe transferido.
- Rentabilidad local del fondo de destino desde el traspaso y rentabilidad acumulada desde el coste original del fondo de origen, también a través de varios traspasos.
- Los traspasos mantienen el coste invertido total y se muestran como salidas/entradas en las series históricas, sin crear una aportación nueva.
- Registro, edición y eliminación de dividendos, con banco opcional y filtros por ticker y cartera.
- Resumen con el valor total, carteras y gráficos de distribución por activo, ticker y estrategia.
- Historial estimado de cartera y patrimonio, con selección de periodo y desglose disponible.
- Sección de movimientos con filtros por ticker, cartera y tipo; incluye calendario y línea temporal.
- Exportación de los movimientos filtrados a CSV y HTML; la opción PDF abre el diálogo de impresión del navegador para guardar como PDF.
- Análisis de tickers con fundamentales disponibles desde Yahoo Finance.
- Interfaz adaptable, tema claro/oscuro y guía de uso integrada.

## Valoración y datos de mercado

- Las cotizaciones se solicitan a través de `yfinance`. Se intenta obtener un precio intradía de cinco minutos; si no hay datos intradía, se recurre al histórico diario.
- Las cotizaciones recientes se almacenan en memoria durante **5 minutos por proceso web**. Si Yahoo Finance no responde, se puede usar la última cotización válida guardada en PostgreSQL.
- El histórico ajustado se almacena en PostgreSQL para reutilizarlo cuando el proveedor no esté disponible; también tiene una caché en memoria.
- Los precios en divisas distintas del euro se convierten a EUR con tipos de cambio de Yahoo Finance.
- Los nombres de activos se guardan en PostgreSQL y se vuelven a consultar, como máximo, una vez al día. Ante límites del proveedor, la aplicación pausa nuevas consultas durante 15 minutos.
- Los datos fundamentales se almacenan temporalmente en memoria; la aplicación puede mostrar un dato reciente en caché si falla una consulta posterior.

No hay un proceso en segundo plano que garantice cotización continua. Las consultas de mercado dependen de la actividad de la aplicación, la disponibilidad de Yahoo Finance y las limitaciones de ese proveedor.

## API

FastAPI publica documentación OpenAPI en `/docs` y el esquema en `/openapi.json`.

| Método y ruta | Uso |
| --- | --- |
| `POST /api/auth/signup` | Crear una cuenta. |
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | Sesión del usuario. |
| `PATCH /api/auth/preferences` · `PATCH /api/auth/password` | Preferencias y cambio de contraseña. |
| `GET /api/overview` | Resumen y carteras del usuario. |
| `POST /api/portfolios` · `DELETE /api/portfolios/{id}` · `DELETE /api/portfolios/{id}/positions/{ticker}` | Crear carteras, borrar una cartera o eliminar una posición. |
| `GET /api/transactions` · `POST /api/transactions` | Consultar y registrar operaciones. |
| `PATCH /api/transactions/{id}` · `DELETE /api/transactions/{id}` | Editar y borrar operaciones. |
| `POST /api/fund-transfers` | Registrar un traspaso entre dos fondos de una misma cartera. |
| `GET /api/dividends` · `POST /api/dividends` | Consultar y registrar dividendos. |
| `PATCH /api/dividends/{id}` · `DELETE /api/dividends/{id}` | Editar y borrar dividendos. |
| `GET /api/history` · `GET /api/portfolios/{id}/history` | Series históricas globales y por cartera. |
| `GET /api/asset-names` · `GET /api/analysis/{ticker}` | Nombres de activos y análisis fundamental. |

Las rutas que acceden a datos personales requieren una sesión válida. La API verifica la propiedad de las carteras y operaciones antes de permitir cambios.

## Puesta en marcha con Docker

Requisitos: Docker Engine y Docker Compose.

1. Crea la configuración local:

   ```bash
   cp .env.example .env
   ```

2. Edita `.env`. Cambia `POSTGRES_PASSWORD` por una contraseña propia y `SESSION_SECRET` por un secreto aleatorio de al menos 32 caracteres. Puedes generar valores con:

   ```bash
   openssl rand -hex 32
   ```

   No subas `.env` al repositorio ni reutilices los valores de ejemplo en un despliegue accesible desde internet.

3. Construye y arranca los servicios:

   ```bash
   docker compose up --build -d
   ```

4. Abre `http://localhost:8000` y crea una cuenta. Si cambias `APP_PORT`, usa el puerto configurado.

Comandos útiles:

```bash
docker compose ps
docker compose logs -f web
docker compose down
```

PostgreSQL persiste en el volumen Docker `portfolio_db`. `docker compose down` conserva el volumen; **no uses `docker compose down -v` salvo que quieras eliminar también la base de datos**.

### Conexión a PostgreSQL

La base de datos se publica solo en `127.0.0.1`. Los valores predeterminados siguientes corresponden a `.env.example`; usa los valores locales si los cambiaste:

| Parámetro | Valor de ejemplo |
| --- | --- |
| Host | `127.0.0.1` |
| Puerto | `5432` (`POSTGRES_PORT`) |
| Base de datos | `portfolio` |
| Usuario | `portfolio` |
| Contraseña | `change-me` — cámbiala antes de usar la aplicación |

Con `psql` instalado en el host:

```bash
psql -h 127.0.0.1 -p 5432 -U portfolio -d portfolio
```

O dentro del contenedor:

```bash
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Las tablas principales son `users`, `portfolios`, `assets`, `transactions` y `dividends`. La caché de mercado usa `market_quotes`, `market_asset_names` y `market_price_history`. El esquema se crea al iniciar la aplicación y las actualizaciones aditivas implementadas se aplican de forma idempotente; por ahora no se utiliza Alembic.

## Configuración

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL` | URL SQLAlchemy. Docker Compose la crea a partir de las variables de PostgreSQL. |
| `POSTGRES_DB` | Nombre de la base de datos. |
| `POSTGRES_USER` | Usuario PostgreSQL. |
| `POSTGRES_PASSWORD` | Contraseña PostgreSQL. |
| `POSTGRES_PORT` | Puerto publicado en localhost (por defecto `5432`). |
| `SESSION_SECRET` | Secreto aleatorio para firmar las sesiones; mínimo 32 caracteres. |
| `COOKIE_SECURE` | Usa `true` para exigir cookies HTTPS en despliegues con TLS. |
| `APP_PORT` | Puerto web local (por defecto `8000`). |

Las variables de configuración y credenciales locales deben mantenerse en `.env`, que está excluido de Git. Para producción, configura HTTPS, `COOKIE_SECURE=true`, contraseñas robustas y copias de seguridad del volumen PostgreSQL.

## Pruebas

La suite de pruebas automatizadas se puede ejecutar en el contenedor web:

```bash
docker compose run --rm --no-deps web python -m unittest app.test_accounting
```

## Consideraciones sobre los resultados

- Los precios pueden estar retrasados, faltar para ciertos tickers o variar según la bolsa y el símbolo utilizado.
- El valor mostrado suma las posiciones abiertas a precio de mercado; no incluye efectivo.
- La evolución histórica es una estimación basada en precios ajustados y operaciones registradas, no un extracto contable.
- La revalorización no realizada compara valor de mercado y coste de las posiciones abiertas. La rentabilidad con dividendos suma los dividendos registrados; ninguna de las dos métricas representa por sí sola el resultado fiscal completo.
- Introduce los precios de compra y los dividendos en EUR. La aplicación no calcula impuestos ni comisiones de operación.
