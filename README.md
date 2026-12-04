# Sincronizador de stock Mercado Libre ↔ Google Sheets

Herramienta de uso personal, hecha con Google Apps Script, para gestionar el stock de mis propias publicaciones de Mercado Libre desde una planilla de Google. Reemplaza el trabajo de entrar publicación por publicación para cambiar el stock.


## Qué hace
- **Lee las publicaciones** del vendedor y las muestra en una planilla: ID, título, precio, stock disponible, estado y link.
- **Actualiza el stock disponible** de cada publicación a partir de lo que el usuario carga en la columna *Stock nuevo*.
- **Informa el resultado** fila por fila: actualizada, omitida o error con su motivo.

## Cómo funciona

```
 Google Sheets (menú "Mercado Libre")
        │
        │  Apps Script (corre en la cuenta de Google del vendedor)
        ▼
 ┌─────────────────────────────┐      OAuth 2.0       ┌──────────────────────┐
 │ 1. Conectar cuenta          │ ───────────────────▶ │ Mercado Libre        │
 │ 2. Traer publicaciones      │ ◀── GET publicaciones │ api.mercadolibre.com │
 │ 3. Enviar cambios de stock  │ ─── PUT stock ──────▶ │                      │
 └─────────────────────────────┘                       └──────────────────────┘
```

1. **Conexión:** el vendedor autoriza la aplicación con el flujo OAuth 2.0 estándar de Mercado Libre. El código de autorización se recibe en la página de redirección del proyecto y se canjea por un *access token*.
2. **Lectura:** se consulta la lista de publicaciones del vendedor y su detalle, en lotes de 20 para respetar los límites de la API.
3. **Actualización:** por cada fila con stock nuevo, se envía un `PUT /items/{id}` con `available_quantity`. Antes de enviar, el usuario confirma la cantidad de cambios.
4. **Renovación:** el token se renueva automáticamente antes de vencer, sin intervención del usuario.

### Endpoints utilizados
| Método | Endpoint | Para qué |
|---|---|---|
| POST | `/oauth/token` | Obtener y renovar el acceso |
| GET | `/users/me` | Identificar la cuenta conectada |
| GET | `/users/{id}/items/search` | Listar las publicaciones del vendedor |
| GET | `/items?ids=…` | Detalle de las publicaciones |
| PUT | `/items/{id}` | Actualizar el stock disponible |

## Datos y seguridad
- **Solo accede a las publicaciones del propio vendedor.** No lee datos de compradores, ventas, pagos ni mensajes.
- **No hay servidor externo:** todo corre dentro de la cuenta de Google del vendedor y los datos quedan en su planilla.
- **Credenciales protegidas:** el Client Secret y los tokens se guardan en las *User Properties* de Apps Script. Otros editores de la planilla no pueden verlos, y nunca se escriben en las celdas.
- **Token en el header:** el token viaja en `Authorization: Bearer` y nunca en la URL.
- **Revocable:** el vendedor puede desconectar la cuenta desde el menú o revocar el acceso desde Mercado Libre.

## Manejo de errores
- Reintentos automáticos ante límites de uso (HTTP 429) y errores temporales (5xx).
- Validación del stock ingresado: números enteros, 0 o mayores.
- Las publicaciones con variaciones o en Full se detectan y se omiten con un aviso, en lugar de fallar.
- Detecta cuentas con stock multiorigen y avisa antes de intentar cambios que la API ignoraría.

## Limitaciones actuales
- No actualiza publicaciones con variaciones ni en Full.
- No soporta stock multiorigen (por depósitos).
- Hasta 1000 publicaciones.

## Próximas mejoras
- Soporte de variaciones (talle, color).
- Sincronización automática programada.
- Avisos cuando una publicación queda sin stock.

## Tecnologías
Google Apps Script (JavaScript) · API de Mercado Libre · OAuth 2.0 · GitHub Pages
