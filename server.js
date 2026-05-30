// ─────────────────────────────────────────────────────────────
//  TICKET SCANNER — Backend Express
//  Procesa imágenes de tickets con Gemini Vision y guarda en Airtable
// ─────────────────────────────────────────────────────────────

require("dotenv").config();

const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const Airtable = require("airtable");

// ─── Validación de variables de entorno ───
const REQUIRED_ENV = [
  "GEMINI_API_KEY",
  "AIRTABLE_API_KEY",
  "AIRTABLE_BASE_ID",
  "AIRTABLE_TABLE_NAME",
];

const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missingEnv.length > 0) {
  console.error(
    `❌ Variables de entorno faltantes: ${missingEnv.join(", ")}\n` +
      `   Copia .env.example a .env y completa los valores.`
  );
  process.exit(1);
}

// ─── Configuración ───
const PORT = process.env.PORT || 3000;
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

// ─── Inicializar Gemini ───
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// ─── Inicializar Airtable ───
Airtable.configure({ apiKey: process.env.AIRTABLE_API_KEY });
const airtableBase = Airtable.base(process.env.AIRTABLE_BASE_ID);
const airtableTable = airtableBase(process.env.AIRTABLE_TABLE_NAME);

// ─── Configuración de Multer (almacenamiento temporal) ───
const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `ticket-${uniqueSuffix}${ext}`);
  },
});

const fileFilter = (_req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    const error = new Error(
      `Tipo de archivo no permitido: ${file.mimetype}. ` +
        `Formatos aceptados: JPG, PNG, WEBP, PDF`
    );
    error.status = 415;
    cb(error, false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE },
});

// ─── Prompt optimizado para Gemini Vision ───
const GEMINI_EXTRACTION_PROMPT = `Eres un sistema de extracción de datos de tickets de compra.
Analiza la imagen del ticket proporcionado y extrae EXACTAMENTE los siguientes campos:

1. "nombre_comercio" (string): El nombre del establecimiento comercial o tienda.
   - Busca en la parte superior del ticket (logotipo, encabezado).
   - Si hay nombre comercial y razón social, prioriza el nombre comercial.

2. "fecha" (string): La fecha de la transacción en formato YYYY-MM-DD.
   - Convierte cualquier formato de fecha encontrado a YYYY-MM-DD.
   - Si solo aparece día y mes sin año, asume el año actual.

3. "importe_total" (number): El importe TOTAL de la compra como número decimal.
   - Busca el total final (después de impuestos, descuentos, etc.).
   - Devuelve solo el número sin símbolo de moneda (ej: 24.50, no "€24.50").
   - Usa punto como separador decimal.

REGLAS ESTRICTAS:
- Responde ÚNICAMENTE con un objeto JSON válido, sin markdown, sin texto adicional.
- Si NO puedes detectar un campo con certeza, usa null para ese campo.
- NO inventes datos. Si no es legible, devuelve null.

EJEMPLO DE RESPUESTA ESPERADA:
{"nombre_comercio": "Supermercados Día", "fecha": "2025-03-15", "importe_total": 47.83}

EJEMPLO CON CAMPOS NO DETECTADOS:
{"nombre_comercio": "Carrefour", "fecha": null, "importe_total": 23.10}

Responde SOLO con el JSON:`;

// ─── App Express ───
const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ─── Middleware de manejo de errores de Multer ───
function handleMulterError(err, _req, res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        success: false,
        error: `El archivo supera el tamaño máximo permitido (${MAX_FILE_SIZE / 1024 / 1024} MB)`,
      });
    }
    return res.status(400).json({
      success: false,
      error: `Error al procesar el archivo: ${err.message}`,
    });
  }
  if (err && err.status === 415) {
    return res.status(415).json({
      success: false,
      error: err.message,
    });
  }
  next(err);
}

// ─── Función auxiliar: limpiar archivo temporal ───
function cleanupFile(filePath) {
  if (filePath && fs.existsSync(filePath)) {
    fs.unlink(filePath, (unlinkErr) => {
      if (unlinkErr) {
        console.error(`⚠️  No se pudo eliminar archivo temporal: ${filePath}`, unlinkErr.message);
      }
    });
  }
}

// ─── Función auxiliar: convertir MIME type para Gemini ───
function getGeminiMimeType(mimetype) {
  const mimeMap = {
    "image/jpeg": "image/jpeg",
    "image/png": "image/png",
    "image/webp": "image/webp",
    "application/pdf": "application/pdf",
  };
  return mimeMap[mimetype] || mimetype;
}

// ──────────────────────────────────────────────────────────
//  POST /api/process
//  Recibe un archivo, lo envía a Gemini Vision y devuelve JSON
// ──────────────────────────────────────────────────────────
app.post("/api/process", upload.single("ticket"), handleMulterError, async (req, res) => {
  let filePath = null;

  try {
    // Verificar que se recibió un archivo
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: "No se recibió ningún archivo. Selecciona un ticket para procesar.",
      });
    }

    filePath = req.file.path;
    const mimeType = getGeminiMimeType(req.file.mimetype);

    console.log(`📄 Procesando: ${req.file.originalname} (${mimeType})`);

    // Leer archivo como base64
    const fileBuffer = fs.readFileSync(filePath);
    const base64Data = fileBuffer.toString("base64");

    // Llamar a Gemini Vision
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });

    const result = await model.generateContent([
      GEMINI_EXTRACTION_PROMPT,
      {
        inlineData: {
          mimeType,
          data: base64Data,
        },
      },
    ]);

    const response = result.response;
    const responseText = response.text().trim();

    console.log(`🤖 Respuesta Gemini (raw): ${responseText}`);

    // Parsear respuesta JSON — limpiar posibles backticks de markdown
    let extractedData;
    try {
      let cleanJson = responseText;
      // Remover bloques de código markdown si los hay
      if (cleanJson.startsWith("```")) {
        cleanJson = cleanJson
          .replace(/^```(?:json)?\s*\n?/, "")
          .replace(/\n?```\s*$/, "");
      }
      extractedData = JSON.parse(cleanJson);
    } catch (parseError) {
      console.error("❌ Error parseando respuesta de Gemini:", parseError.message);
      console.error("   Respuesta recibida:", responseText);
      // Devolver campos en null como fallback
      extractedData = {
        nombre_comercio: null,
        fecha: null,
        importe_total: null,
      };
    }

    // Normalizar: asegurar que los 3 campos existan
    const normalizedData = {
      nombre_comercio: extractedData.nombre_comercio || null,
      fecha: extractedData.fecha || null,
      importe_total:
        extractedData.importe_total !== undefined && extractedData.importe_total !== null
          ? Number(extractedData.importe_total)
          : null,
    };

    // Validar formato de fecha si existe
    if (normalizedData.fecha) {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(normalizedData.fecha)) {
        console.warn(`⚠️  Fecha en formato inesperado: ${normalizedData.fecha}`);
        // Intentar no romper, pero avisar
      }
    }

    // Validar importe_total
    if (normalizedData.importe_total !== null && isNaN(normalizedData.importe_total)) {
      normalizedData.importe_total = null;
    }

    console.log("✅ Datos extraídos:", normalizedData);

    return res.json({
      success: true,
      data: normalizedData,
    });
  } catch (error) {
    console.error("❌ Error en /api/process:", error.message);

    // Diferenciar errores de Gemini
    if (
      error.message.includes("API key") ||
      error.message.includes("PERMISSION_DENIED") ||
      error.message.includes("authentication")
    ) {
      return res.status(401).json({
        success: false,
        error: "Error de autenticación con Gemini API. Verifica tu GEMINI_API_KEY.",
      });
    }

    if (
      error.message.includes("quota") ||
      error.message.includes("RESOURCE_EXHAUSTED")
    ) {
      return res.status(429).json({
        success: false,
        error: "Se ha excedido la cuota de la API de Gemini. Intenta más tarde.",
      });
    }

    // Error genérico de Gemini / red
    return res.status(502).json({
      success: false,
      error: "No se pudo procesar el ticket. El servicio de IA no está disponible en este momento.",
      data: {
        nombre_comercio: null,
        fecha: null,
        importe_total: null,
      },
    });
  } finally {
    // SIEMPRE limpiar el archivo temporal
    cleanupFile(filePath);
  }
});

// ──────────────────────────────────────────────────────────
//  POST /api/save
//  Recibe datos validados del frontend y los inserta en Airtable
// ──────────────────────────────────────────────────────────
app.post("/api/save", async (req, res) => {
  try {
    const { nombre_comercio, fecha, importe_total } = req.body;

    // Validación de campos requeridos
    const errors = [];

    if (!nombre_comercio || typeof nombre_comercio !== "string" || !nombre_comercio.trim()) {
      errors.push("nombre_comercio es obligatorio y debe ser texto");
    }

    if (!fecha || typeof fecha !== "string") {
      errors.push("fecha es obligatoria");
    } else {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(fecha)) {
        errors.push("fecha debe tener el formato YYYY-MM-DD");
      }
    }

    if (importe_total === undefined || importe_total === null || importe_total === "") {
      errors.push("importe_total es obligatorio");
    } else if (isNaN(Number(importe_total)) || Number(importe_total) < 0) {
      errors.push("importe_total debe ser un número positivo");
    }

    if (errors.length > 0) {
      return res.status(422).json({
        success: false,
        error: "Datos inválidos. Corrige los siguientes campos:",
        details: errors,
      });
    }

    // Preparar registro para Airtable
    // Mapeo: snake_case interno → PascalCase de Airtable
    const record = {
      NombreComercio: nombre_comercio.trim(),
      Fecha: fecha,
      ImporteTotal: Number(importe_total),
    };

    console.log("💾 Guardando en Airtable:", record);

    // Insertar en Airtable
    const createdRecord = await new Promise((resolve, reject) => {
      airtableTable.create(
        [{ fields: record }],
        { typecast: true },
        (err, records) => {
          if (err) {
            reject(err);
          } else {
            resolve(records[0]);
          }
        }
      );
    });

    console.log(`✅ Registro creado en Airtable: ${createdRecord.id}`);

    return res.json({
      success: true,
      message: "Ticket guardado correctamente en Airtable",
      recordId: createdRecord.id,
    });
  } catch (error) {
    console.error("❌ Error en /api/save:", error.message);

    // Errores específicos de Airtable
    if (error.statusCode === 401 || error.statusCode === 403) {
      return res.status(401).json({
        success: false,
        error: "Error de autenticación con Airtable. Verifica tu AIRTABLE_API_KEY.",
      });
    }

    if (error.statusCode === 404) {
      return res.status(404).json({
        success: false,
        error: "Base o tabla de Airtable no encontrada. Verifica AIRTABLE_BASE_ID y AIRTABLE_TABLE_NAME.",
      });
    }

    if (error.statusCode === 422) {
      let fieldInfo = "";
      if (error.message) {
        fieldInfo = ` Detalle: ${error.message}`;
      }
      return res.status(422).json({
        success: false,
        error: `Airtable rechazó los datos. Verifica que los nombres de campos coincidan con tu tabla.${fieldInfo}`,
      });
    }

    return res.status(500).json({
      success: false,
      error: "Error inesperado al guardar en Airtable. Revisa la consola del servidor.",
    });
  }
});

// ─── Manejo global de errores ───
app.use((err, _req, res, _next) => {
  console.error("❌ Error no manejado:", err.message);
  res.status(500).json({
    success: false,
    error: "Error interno del servidor",
  });
});

// ─── Iniciar servidor ───
app.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║       🧾 TICKET SCANNER — Activo            ║
  ║       http://localhost:${PORT}                  ║
  ╠══════════════════════════════════════════════╣
  ║  Gemini API:    ✓ Configurado                ║
  ║  Airtable:      ✓ Configurado                ║
  ║  Tabla:         ${process.env.AIRTABLE_TABLE_NAME.padEnd(25)}║
  ╚══════════════════════════════════════════════╝
  `);
});
