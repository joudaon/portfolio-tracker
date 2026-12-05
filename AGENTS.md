# Contexto del proyecto

Nummus es un portfolio tracker web privado para registrar carteras, operaciones y dividendos, consultar precios de mercado y ver la evolución estimada de las posiciones.

## Funcionalidad y reglas de negocio

- Registro e inicio de sesión; cada usuario solo accede a sus carteras, operaciones, dividendos y activos.
- Los usuarios pueden crear varias carteras con estrategia. Cada ticker se clasifica como acción, ETF, fondo o alternativo.
- Compras y ventas calculan unidades abiertas y coste medio ponderado. El valor actual es unidades abiertas por precio de mercado; no incluye efectivo ni impuestos. Si falta alguna cotización, la rentabilidad es parcial solo sobre posiciones cotizadas y la interfaz debe indicarlo; si ninguna posición tiene precio, es desconocida.
- El detalle de cartera muestra la revalorización (importe y porcentaje sobre coste de posiciones cotizadas) y la revalorización más todos los dividendos registrados (importe y porcentaje sobre coste actual de posiciones abiertas). Las ganancias/pérdidas realizadas por ventas no están incluidas.
- Los movimientos reúnen compras, ventas y dividendos; se pueden filtrar por ticker, cartera y tipo y se muestran en una cronología agrupada por fecha, situada encima de un calendario mensual con detalles por día. Ambas pantallas de cronología paginan diez fechas con flechas laterales. Se pueden registrar compras/ventas y dividendos desde Movimientos. Cada movimiento conserva y muestra el banco elegido (ING, MyInvestor, DEGIRO, Interactive Brokers, BBVA, Kutxabank, Trade Republic, Cobas, Revolut o Indexa Capital). El intervalo predeterminado de la cronología es el último mes y hay rangos personalizados.
- Los dividendos requieren una posición abierta y tienen filtros, gráfico por ticker e histórico acumulado, cronología agrupada por fecha y calendario mensual navegable. Los filtros de ticker/cartera se aplican a estas vistas y al historial.
- El resumen global siempre muestra todas las carteras; el submenú de cada cartera tiene botones separados para su resumen y sus posiciones. Al seleccionar una cartera, sus movimientos, dividendos y formularios quedan limitados a ella.
- El resumen global muestra la evolución estimada agregada de todas las carteras, seleccionable por 1, 3 o 6 meses, 1 año, YTD, desde el inicio o intervalo personalizado y desglosable por tipo de activo, ticker o cartera. Las series se pueden activar individualmente o todas a la vez; cada resumen de cartera incluye su propia evolución estimada y métricas de dinero invertido/valor actual. Los enlaces del resumen llevan al historial de compras del ticker.
- La vista de posiciones permite ordenar por nombre, valor actual, revalorización en euros o porcentaje. Muestra coste medio, precio/valor actual y revalorización por activo y por compra, incluido el banco de cada compra; se permite editar o borrar compras si la secuencia restante sigue siendo contablemente válida. Las ventas reducen proporcionalmente las unidades abiertas atribuidas a las compras, igual que el cálculo de coste medio; las compras completamente vendidas se mantienen en el historial sin valor actual.
- El resumen muestra gráficos de composición por ticker y por tipo de activo; al ver todas las carteras añade un tercero por estrategia/tipo de cartera. Al seleccionar una cartera, solo quedan los dos gráficos filtrados por esa cartera.
- Los donuts permiten alternar importes y porcentajes; el tema claro/oscuro se controla desde la interfaz y se conserva entre sesiones en el navegador.
- Durante la comprobación de sesión y las consultas del espacio de trabajo se muestra un indicador accesible de carga; con una cartera seleccionada, se mantiene hasta terminar también su consulta de evolución histórica.
- Seleccionar una cartera en el lateral establece el ámbito de toda la interfaz (resumen, movimientos, dividendos y formularios); los filtros de cartera se fijan en esa cartera hasta volver a la vista conjunta.
- Las posiciones se pueden borrar con confirmación; la eliminación afecta operaciones y dividendos de ese ticker solo en esa cartera. Mantener activos y datos de otras carteras/usuarios.
- Precios e históricos proceden de `yfinance` y se convierten a EUR. La cotización reciente en memoria vive cinco minutos; la última válida se conserva en `market_quotes` y los cierres diarios en `market_price_history`. Si Yahoo Finance limita o falla, usar los valores guardados con un aviso de que pueden estar desactualizados. No sustituir una cotización por el coste de compra.
- Los nombres de los activos se obtienen de `longName` o `shortName` de Yahoo Finance mediante `/api/asset-names`, autenticado y limitado a tickers del usuario. Se guardan en la tabla global de datos de mercado `market_asset_names` y se actualizan como máximo cada 24 horas; si Yahoo limita las consultas, conservar el último nombre y pausar nuevos intentos durante 15 minutos. Si nunca se resolvió un nombre, la interfaz conserva el ticker.

## Arquitectura y archivos

- Backend: FastAPI y SQLAlchemy en `app/main.py`; PostgreSQL en Docker.
- Frontend sin framework: HTML en `app/templates/index.html`, lógica y navegación delegada en `app/static/app.js`, estilos en `app/static/styles.css`.
- API principal: `/api/auth/{signup,login,me,logout}`, `/api/overview`, `/api/history` (histórico agregado), `/api/portfolios`, `/api/portfolios/{id}/history`, `/api/transactions` (incluye edición y borrado) y `/api/dividends`.
- Contraseñas con hash Argon2id; autenticación mediante cookie de sesión.
- Modelos nuevos se crean mediante `Base.metadata.create_all()` al iniciar. No hay sistema de migraciones configurado; `ensure_transaction_bank_column()` aplica de forma idempotente la columna `transactions.bank` a bases existentes.

## Desarrollo y comprobaciones

- Configuración local: copiar `.env.example` a `.env`; nunca leer, mostrar, registrar ni versionar secretos de `.env`.
- Arranque: `docker compose up --build -d`.
- Pruebas backend: `docker compose exec web python -m unittest app.test_accounting`.
- Comprobación de cambios: `git diff --check`.
- Tras modificar el backend o el frontend, reconstruir solo la aplicación con `docker compose up -d --build web`; conservar el volumen `portfolio_db` y no usar `docker compose down -v`.
- PostgreSQL se publica solo en localhost. Consultar README para conexión; no incluir credenciales en este archivo.

## Mantenimiento

- Mantener cambios acotados y seguir el estilo existente; actualizar el README cuando cambie el comportamiento visible o la configuración.
- Añadir pruebas focalizadas en `app/test_accounting.py` para cambios de contabilidad, cotizaciones o aislamiento de usuario.
- No guardar credenciales, datos personales ni contenido de `.env` en documentación o contexto del repositorio.
