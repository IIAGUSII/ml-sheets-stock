/**
 * Sincronizador de stock  Mercado Libre <-> Google Sheets  (v1)
 *
 * Qué hace:
 *   - Trae tus publicaciones de Mercado Libre a la hoja "Publicaciones".
 *   - Te deja escribir el stock nuevo en la columna "Stock nuevo" y lo envía a ML.
 *
 * Limitaciones de esta versión (a propósito, para arrancar simple):
 *   - No actualiza publicaciones con variaciones ni publicaciones en Full.
 *   - No soporta cuentas con stock multiorigen (warehouse_management).
 *   - Trae como máximo 1000 publicaciones.
 */

const ML_API = 'https://api.mercadolibre.com';
const ML_AUTH_URL = 'https://auth.mercadolibre.com.ar/authorization';
const NOMBRE_HOJA = 'Publicaciones';
const MARGEN_RENOVACION_MS = 10 * 60 * 1000; // renovar el token 10 min antes de que venza

const ENCABEZADOS = ['ID', 'Título', 'Precio', 'Stock ML', 'Stock nuevo', 'Estado', 'Notas', 'Link', 'Resultado', 'Última sync'];
const COL = { ID: 1, TITULO: 2, PRECIO: 3, STOCK_ML: 4, STOCK_NUEVO: 5, ESTADO: 6, NOTAS: 7, LINK: 8, RESULTADO: 9, SYNC: 10 };


// ───────────────────────────── Menú ─────────────────────────────

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Mercado Libre')
    .addItem('1. Configurar credenciales', 'configurarCredenciales')
    .addItem('2. Conectar cuenta', 'conectarCuenta')
    .addSeparator()
    .addItem('Traer publicaciones', 'traerPublicaciones')
    .addItem('Enviar cambios de stock', 'enviarCambiosStock')
    .addSeparator()
    .addItem('Ver estado de la conexión', 'verEstado')
    .addItem('Desconectar cuenta', 'desconectar')
    .addToUi();
}

/** Ejecuta una acción del menú y muestra cualquier error en un cartel en vez de fallar en silencio. */
function ejecutar_(accion) {
  try {
    accion();
  } catch (e) {
    if (e && e.message === 'Cancelado') return;
    SpreadsheetApp.getUi().alert('Error', e.message || String(e), SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

/** Las credenciales y tokens se guardan por usuario: otros editores de la planilla no los ven. */
function props_() {
  return PropertiesService.getUserProperties();
}


// ───────────────────────── Configuración ─────────────────────────

function configurarCredenciales() {
  ejecutar_(() => {
    const ui = SpreadsheetApp.getUi();
    const appId = pedirDato_(ui, 'App ID', 'Pegá el App ID (Client ID) de tu aplicación de Mercado Libre:');
    const secret = pedirDato_(ui, 'Client Secret', 'Pegá el Client Secret (clave secreta) de tu aplicación:');
    const redirectUri = pedirDato_(ui, 'Redirect URI', 'Pegá la Redirect URI EXACTA que configuraste en la aplicación (ej: https://www.google.com):');

    props_().setProperties({ ML_APP_ID: appId, ML_SECRET: secret, ML_REDIRECT_URI: redirectUri });
    ui.alert('Credenciales guardadas. Ahora usá "2. Conectar cuenta".');
  });
}

function pedirDato_(ui, titulo, mensaje) {
  const r = ui.prompt(titulo, mensaje, ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) throw new Error('Cancelado');
  const valor = r.getResponseText().trim();
  if (!valor) throw new Error('El valor de "' + titulo + '" no puede estar vacío.');
  return valor;
}

function credenciales_() {
  const p = props_();
  const c = { appId: p.getProperty('ML_APP_ID'), secret: p.getProperty('ML_SECRET'), redirectUri: p.getProperty('ML_REDIRECT_URI') };
  if (!c.appId || !c.secret || !c.redirectUri) {
    throw new Error('Faltan las credenciales. Usá "1. Configurar credenciales" en el menú Mercado Libre.');
  }
  return c;
}


// ─────────────────────── Conexión (OAuth 2.0) ───────────────────────

function conectarCuenta() {
  ejecutar_(() => {
    const c = credenciales_();
    const url = ML_AUTH_URL +
      '?response_type=code' +
      '&client_id=' + encodeURIComponent(c.appId) +
      '&redirect_uri=' + encodeURIComponent(c.redirectUri);

    const html = HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;font-size:13px">' +
      '<p><b>1.</b> <a href="' + url.replace(/&/g, '&amp;') + '" target="_blank">Abrí este link</a> y autorizá la aplicación con tu cuenta de Mercado Libre.</p>' +
      '<p><b>2.</b> Te va a llevar a tu Redirect URI. Copiá la <b>URL completa</b> de la barra de direcciones (tiene <code>code=...</code>) y pegala acá. Hacelo rápido: el código vence en pocos minutos.</p>' +
      '<input id="code" style="width:100%;padding:6px" placeholder="https://...?code=TG-...">' +
      '<p><button id="btn" onclick="enviar()">Conectar</button></p>' +
      '<p id="msg"></p>' +
      '</div>' +
      '<script>' +
      'function enviar(){' +
      '  var msg=document.getElementById("msg"); var btn=document.getElementById("btn");' +
      '  btn.disabled=true; msg.textContent="Conectando...";' +
      '  google.script.run' +
      '    .withSuccessHandler(function(m){ msg.textContent=m; })' +
      '    .withFailureHandler(function(e){ msg.textContent="Error: "+e.message; btn.disabled=false; })' +
      '    .canjearCodigo(document.getElementById("code").value);' +
      '}' +
      '</script>'
    ).setWidth(500).setHeight(300);

    SpreadsheetApp.getUi().showModalDialog(html, 'Conectar Mercado Libre');
  });
}

/** Lo llama el diálogo de conexión. Acepta la URL completa o solo el código. */
function canjearCodigo(entrada) {
  const texto = String(entrada || '').trim();
  const m = texto.match(/[?&]code=([^&#\s]+)/);
  const code = m ? decodeURIComponent(m[1]) : texto;
  if (!code) throw new Error('No encontré el código. Pegá la URL completa a la que te redirigió Mercado Libre.');

  const c = credenciales_();
  const tokens = pedirToken_({
    grant_type: 'authorization_code',
    client_id: c.appId,
    client_secret: c.secret,
    code: code,
    redirect_uri: c.redirectUri,
  });
  guardarTokens_(tokens);

  const yo = mlFetch_('/users/me');
  props_().setProperties({
    ML_USER_ID: String(yo.id),
    ML_NICKNAME: yo.nickname || '',
    ML_TAGS: JSON.stringify(yo.tags || []),
  });
  return 'Conectado como ' + yo.nickname + '. Ya podés cerrar esta ventana.';
}

function pedirToken_(payload) {
  const res = UrlFetchApp.fetch(ML_API + '/oauth/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    headers: { Accept: 'application/json' },
    payload: payload,
    muteHttpExceptions: true,
  });
  const body = parsearJson_(res.getContentText());
  if (res.getResponseCode() !== 200) {
    throw new Error('Mercado Libre rechazó la autenticación (' + res.getResponseCode() + '): ' + describirError_(body, res.getContentText()));
  }
  return body;
}

function guardarTokens_(t) {
  // El refresh_token es de un solo uso: siempre hay que guardar el nuevo que devuelve ML.
  props_().setProperties({
    ML_ACCESS_TOKEN: t.access_token,
    ML_REFRESH_TOKEN: t.refresh_token,
    ML_EXPIRES_AT: String(Date.now() + Number(t.expires_in || 0) * 1000),
  });
}

/** Devuelve un access token válido, renovándolo si está por vencer. */
function accessToken_() {
  const p = props_();
  if (!p.getProperty('ML_ACCESS_TOKEN')) {
    throw new Error('Primero conectá tu cuenta (menú Mercado Libre → 2. Conectar cuenta).');
  }
  if (Date.now() < Number(p.getProperty('ML_EXPIRES_AT') || 0) - MARGEN_RENOVACION_MS) {
    return p.getProperty('ML_ACCESS_TOKEN');
  }

  // Lock para que dos ejecuciones a la vez no gasten el mismo refresh_token.
  const lock = LockService.getUserLock();
  lock.waitLock(30000);
  try {
    if (Date.now() < Number(p.getProperty('ML_EXPIRES_AT') || 0) - MARGEN_RENOVACION_MS) {
      return p.getProperty('ML_ACCESS_TOKEN'); // otra ejecución ya lo renovó
    }
    const c = credenciales_();
    let tokens;
    try {
      tokens = pedirToken_({
        grant_type: 'refresh_token',
        client_id: c.appId,
        client_secret: c.secret,
        refresh_token: p.getProperty('ML_REFRESH_TOKEN'),
      });
    } catch (e) {
      throw new Error('No pude renovar el acceso. Volvé a usar "2. Conectar cuenta".\nDetalle: ' + e.message);
    }
    guardarTokens_(tokens);
    return tokens.access_token;
  } finally {
    lock.releaseLock();
  }
}


// ─────────────────────────── Cliente API ───────────────────────────

/** Llama a la API de ML con reintentos para errores 429 (demasiadas llamadas) y 5xx. */
function mlFetch_(ruta, opciones) {
  opciones = opciones || {};
  const params = {
    method: opciones.method || 'get',
    headers: { Authorization: 'Bearer ' + accessToken_(), Accept: 'application/json' },
    muteHttpExceptions: true,
  };
  if (opciones.body !== undefined) {
    params.contentType = 'application/json';
    params.payload = JSON.stringify(opciones.body);
  }

  for (let intento = 1; ; intento++) {
    const res = UrlFetchApp.fetch(ML_API + ruta, params);
    const status = res.getResponseCode();
    const texto = res.getContentText();

    if (status === 429 && intento < 4) { Utilities.sleep(2000 * intento); continue; }
    if (status >= 500 && intento < 3) { Utilities.sleep(1000 * intento); continue; }

    const body = parsearJson_(texto);
    if (status < 200 || status >= 300) {
      const err = new Error('ML ' + status + ': ' + describirError_(body, texto));
      err.status = status;
      throw err;
    }
    return body;
  }
}

function parsearJson_(texto) {
  if (!texto) return null;
  try { return JSON.parse(texto); } catch (e) { return null; }
}

function describirError_(body, texto) {
  if (!body) return String(texto || 'sin detalle').slice(0, 300);
  let msg = body.message || body.error || JSON.stringify(body).slice(0, 300);
  if (Array.isArray(body.cause) && body.cause.length) {
    msg += ' → ' + body.cause.map(c => c.message || c.code || JSON.stringify(c)).join(' | ');
  }
  return msg;
}


// ───────────────────────── Traer publicaciones ─────────────────────────

function traerPublicaciones() {
  ejecutar_(() => {
    const userId = props_().getProperty('ML_USER_ID');
    if (!userId) throw new Error('Primero conectá tu cuenta (menú Mercado Libre → 2. Conectar cuenta).');
    const libro = SpreadsheetApp.getActive();

    // 1) IDs de todas las publicaciones (de a 50; la API permite hasta offset 1000 con este método)
    const ids = [];
    const limite = 50;
    for (let offset = 0; ; offset += limite) {
      if (offset >= 1000) {
        libro.toast('Tenés más de 1000 publicaciones: esta versión trae las primeras 1000.', 'Aviso', 10);
        break;
      }
      const r = mlFetch_('/users/' + userId + '/items/search?limit=' + limite + '&offset=' + offset);
      ids.push.apply(ids, r.results || []);
      if (!r.results || r.results.length === 0 || offset + limite >= r.paging.total) break;
    }

    // 2) Detalle de cada publicación (la API acepta hasta 20 IDs por llamada)
    const ahora = new Date();
    const filas = [];
    for (let i = 0; i < ids.length; i += 20) {
      const lote = ids.slice(i, i + 20);
      const respuesta = mlFetch_('/items?ids=' + lote.join(','));
      respuesta.forEach((x, j) => {
        const it = x.body || {};
        const id = it.id || lote[j];
        if (x.code !== 200) {
          filas.push([id, '', '', '', '', '', '', '', '❌ No se pudo leer: ' + describirError_(it, ''), ahora]);
          return;
        }
        filas.push([id, it.title, it.price, it.available_quantity, '', it.status, notasDe_(it), it.permalink, '', ahora]);
      });
    }

    // 3) Conservar el "Stock nuevo" que el usuario haya cargado y todavía no envió
    const hoja = obtenerHoja_();
    const pendientes = {};
    if (hoja.getLastRow() > 1) {
      hoja.getRange(2, 1, hoja.getLastRow() - 1, COL.STOCK_NUEVO).getValues().forEach(f => {
        if (f[COL.STOCK_NUEVO - 1] !== '') pendientes[f[COL.ID - 1]] = f[COL.STOCK_NUEVO - 1];
      });
    }
    filas.forEach(f => { if (pendientes[f[0]] !== undefined) f[COL.STOCK_NUEVO - 1] = pendientes[f[0]]; });

    escribirHoja_(hoja, filas);
    libro.toast(filas.length + ' publicaciones cargadas.', 'Mercado Libre', 5);
  });
}

/** Marca las publicaciones que esta versión no puede actualizar. */
function notasDe_(it) {
  const notas = [];
  if (it.variations && it.variations.length) notas.push(it.variations.length + ' variaciones');
  if (it.shipping && it.shipping.logistic_type === 'fulfillment') notas.push('Full (stock lo maneja ML)');
  return notas.join(', ');
}

function obtenerHoja_() {
  const libro = SpreadsheetApp.getActive();
  return libro.getSheetByName(NOMBRE_HOJA) || libro.insertSheet(NOMBRE_HOJA);
}

function escribirHoja_(hoja, filas) {
  hoja.clear();
  hoja.getRange(1, 1, 1, ENCABEZADOS.length).setValues([ENCABEZADOS])
    .setFontWeight('bold').setBackground('#fff159'); // amarillo ML
  hoja.setFrozenRows(1);

  if (filas.length) {
    hoja.getRange(2, 1, filas.length, ENCABEZADOS.length).setValues(filas);
    hoja.getRange(2, COL.PRECIO, filas.length, 1).setNumberFormat('$ #,##0.00');
    hoja.getRange(2, COL.SYNC, filas.length, 1).setNumberFormat('dd/mm/yyyy hh:mm');
    // Columna editable resaltada; filas no soportadas en gris
    hoja.getRange(2, COL.STOCK_NUEVO, filas.length, 1).setBackground('#e8f5e9');
    filas.forEach((f, i) => {
      if (f[COL.NOTAS - 1]) hoja.getRange(i + 2, COL.STOCK_NUEVO).setBackground('#eeeeee');
    });
  }
  hoja.getRange(1, COL.STOCK_NUEVO).setNote('Escribí acá el stock nuevo y usá "Enviar cambios de stock".');
  hoja.autoResizeColumns(1, ENCABEZADOS.length);
  hoja.setColumnWidth(COL.TITULO, 320);
  hoja.setColumnWidth(COL.LINK, 200);
}


// ───────────────────────── Enviar stock ─────────────────────────

function enviarCambiosStock() {
  ejecutar_(() => {
    const ui = SpreadsheetApp.getUi();
    const tags = JSON.parse(props_().getProperty('ML_TAGS') || '[]');
    if (tags.indexOf('warehouse_management') !== -1) {
      throw new Error('Tu cuenta usa stock multiorigen (por depósitos). En ese modo el stock se actualiza por otro endpoint, que esta versión todavía no soporta.');
    }

    const hoja = SpreadsheetApp.getActive().getSheetByName(NOMBRE_HOJA);
    if (!hoja || hoja.getLastRow() < 2) throw new Error('No hay publicaciones. Usá primero "Traer publicaciones".');
    const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, ENCABEZADOS.length).getValues();

    const aEnviar = datos.filter(f => f[COL.STOCK_NUEVO - 1] !== '').length;
    if (!aEnviar) { ui.alert('No hay cambios: completá la columna "Stock nuevo" en las filas que quieras actualizar.'); return; }
    const ok = ui.alert('Confirmar', 'Se van a enviar ' + aEnviar + ' cambios de stock a Mercado Libre. ¿Seguimos?', ui.ButtonSet.YES_NO);
    if (ok !== ui.Button.YES) return;

    const cuenta = { actualizadas: 0, omitidas: 0, errores: 0 };
    datos.forEach((f, i) => {
      const valor = f[COL.STOCK_NUEVO - 1];
      if (valor === '') return;
      const fila = i + 2;
      const resultado = msg => hoja.getRange(fila, COL.RESULTADO).setValue(msg);
      const cantidad = Number(valor);

      if (!Number.isInteger(cantidad) || cantidad < 0) { resultado('❌ Stock inválido: tiene que ser un número entero, 0 o mayor'); cuenta.errores++; return; }
      if (f[COL.NOTAS - 1]) { resultado('⏭️ Omitida: ' + f[COL.NOTAS - 1] + ' (no soportado en v1)'); cuenta.omitidas++; return; }
      if (cantidad === Number(f[COL.STOCK_ML - 1])) {
        hoja.getRange(fila, COL.STOCK_NUEVO).clearContent();
        resultado('Sin cambios');
        return;
      }

      try {
        const it = mlFetch_('/items/' + f[COL.ID - 1], { method: 'put', body: { available_quantity: cantidad } });
        hoja.getRange(fila, COL.STOCK_ML).setValue(it.available_quantity);
        hoja.getRange(fila, COL.ESTADO).setValue(it.status);
        hoja.getRange(fila, COL.STOCK_NUEVO).clearContent();
        hoja.getRange(fila, COL.SYNC).setValue(new Date());
        if (it.available_quantity !== cantidad) {
          resultado('⚠️ ML respondió OK pero el stock quedó en ' + it.available_quantity + '. Revisá en ML (puede ser stock multiorigen).');
        } else {
          resultado(cantidad === 0 ? '✅ Actualizada (con stock 0, ML la pausa)' : '✅ Actualizada');
        }
        cuenta.actualizadas++;
      } catch (e) {
        resultado('❌ ' + e.message);
        cuenta.errores++;
      }
    });

    ui.alert('Listo', cuenta.actualizadas + ' actualizadas, ' + cuenta.omitidas + ' omitidas, ' + cuenta.errores + ' con error.\nEl detalle está en la columna "Resultado".', ui.ButtonSet.OK);
  });
}


// ───────────────────────── Utilidades ─────────────────────────

function verEstado() {
  ejecutar_(() => {
    const p = props_();
    if (!p.getProperty('ML_ACCESS_TOKEN')) { SpreadsheetApp.getUi().alert('No hay ninguna cuenta conectada.'); return; }
    const vence = new Date(Number(p.getProperty('ML_EXPIRES_AT') || 0));
    SpreadsheetApp.getUi().alert(
      'Cuenta: ' + p.getProperty('ML_NICKNAME') + ' (ID ' + p.getProperty('ML_USER_ID') + ')\n' +
      'El token actual vence: ' + vence.toLocaleString() + '\n(se renueva solo cuando hace falta)'
    );
  });
}

function desconectar() {
  ejecutar_(() => {
    ['ML_ACCESS_TOKEN', 'ML_REFRESH_TOKEN', 'ML_EXPIRES_AT', 'ML_USER_ID', 'ML_NICKNAME', 'ML_TAGS']
      .forEach(k => props_().deleteProperty(k));
    SpreadsheetApp.getUi().alert('Cuenta desconectada. Las credenciales de la app siguen guardadas.');
  });
}
