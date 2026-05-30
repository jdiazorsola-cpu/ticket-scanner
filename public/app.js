// ══════════════════════════════════════════════════════════
//  TICKET SCANNER — Client-side Logic
//  Manejo de upload, fetch a API, render de resultados
// ══════════════════════════════════════════════════════════

(function () {
  "use strict";

  // ─── DOM References ───
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const dom = {
    // Upload step
    uploadForm: $("#upload-form"),
    dropzone: $("#dropzone"),
    dropzoneContent: $("#dropzone-content"),
    dropzonePreview: $("#dropzone-preview"),
    fileInput: $("#file-input"),
    previewImage: $("#preview-image"),
    previewPdf: $("#preview-pdf"),
    previewName: $("#preview-name"),
    removeFile: $("#remove-file"),
    btnProcess: $("#btn-process"),
    btnProcessText: $("#btn-process-text"),
    btnProcessSpinner: $("#btn-process-spinner"),

    // Results step
    resultsForm: $("#results-form"),
    inputNombre: $("#input-nombre"),
    inputFecha: $("#input-fecha"),
    inputImporte: $("#input-importe"),
    badgeNombre: $("#badge-nombre"),
    badgeFecha: $("#badge-fecha"),
    badgeImporte: $("#badge-importe"),
    fieldNombre: $("#field-nombre"),
    fieldFecha: $("#field-fecha"),
    fieldImporte: $("#field-importe"),
    btnBack: $("#btn-back"),
    btnSave: $("#btn-save"),
    btnSaveText: $("#btn-save-text"),
    btnSaveSpinner: $("#btn-save-spinner"),

    // Success step
    successRecordId: $("#success-record-id"),
    btnNew: $("#btn-new"),

    // Panels & stepper
    stepUpload: $("#step-upload"),
    stepResults: $("#step-results"),
    stepSuccess: $("#step-success"),
    stepIndicators: [
      $("#step-indicator-1"),
      $("#step-indicator-2"),
      $("#step-indicator-3"),
    ],

    // Toast
    toastContainer: $("#toast-container"),
  };

  // ─── State ───
  let selectedFile = null;

  // ══════════════════════════════════════════════════════
  //  STEP NAVIGATION
  // ══════════════════════════════════════════════════════

  function goToStep(stepNumber) {
    const panels = [dom.stepUpload, dom.stepResults, dom.stepSuccess];

    // Hide all panels
    panels.forEach((panel) => {
      panel.hidden = true;
      panel.classList.remove("step-panel--active");
    });

    // Show target panel
    const target = panels[stepNumber - 1];
    target.hidden = false;
    // Trigger reflow for animation
    void target.offsetWidth;
    target.classList.add("step-panel--active");

    // Update stepper indicators
    dom.stepIndicators.forEach((indicator, i) => {
      indicator.classList.remove("stepper__step--active", "stepper__step--done");
      if (i + 1 === stepNumber) {
        indicator.classList.add("stepper__step--active");
      } else if (i + 1 < stepNumber) {
        indicator.classList.add("stepper__step--done");
      }
    });

    // Scroll to top
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ══════════════════════════════════════════════════════
  //  DRAG & DROP + FILE SELECT
  // ══════════════════════════════════════════════════════

  // Click to open file picker
  dom.dropzone.addEventListener("click", (e) => {
    if (e.target === dom.removeFile || dom.removeFile.contains(e.target)) return;
    dom.fileInput.click();
  });

  // Keyboard accessibility
  dom.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      dom.fileInput.click();
    }
  });

  // File selected via input
  dom.fileInput.addEventListener("change", () => {
    if (dom.fileInput.files.length > 0) {
      handleFile(dom.fileInput.files[0]);
    }
  });

  // Drag events
  dom.dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dom.dropzone.classList.add("dropzone--dragover");
  });

  dom.dropzone.addEventListener("dragleave", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dom.dropzone.classList.remove("dropzone--dragover");
  });

  dom.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dom.dropzone.classList.remove("dropzone--dragover");

    if (e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  // Remove file
  dom.removeFile.addEventListener("click", (e) => {
    e.stopPropagation();
    clearFile();
  });

  // ─── Handle file selection ───
  function handleFile(file) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/pdf",
    ];

    if (!allowedTypes.includes(file.type)) {
      showToast(
        "Formato no permitido. Usa JPG, PNG, WEBP o PDF.",
        "error"
      );
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showToast("El archivo supera el límite de 10 MB.", "error");
      return;
    }

    selectedFile = file;

    // Show preview
    dom.dropzoneContent.hidden = true;
    dom.dropzonePreview.hidden = false;
    dom.dropzone.classList.add("dropzone--has-file");
    dom.previewName.textContent = file.name;

    if (file.type === "application/pdf") {
      dom.previewImage.hidden = true;
      dom.previewPdf.hidden = false;
    } else {
      dom.previewPdf.hidden = true;
      dom.previewImage.hidden = false;
      const reader = new FileReader();
      reader.onload = (e) => {
        dom.previewImage.src = e.target.result;
      };
      reader.readAsDataURL(file);
    }

    dom.btnProcess.disabled = false;
  }

  // ─── Clear file ───
  function clearFile() {
    selectedFile = null;
    dom.fileInput.value = "";
    dom.dropzoneContent.hidden = false;
    dom.dropzonePreview.hidden = true;
    dom.dropzone.classList.remove("dropzone--has-file");
    dom.previewImage.src = "";
    dom.previewImage.hidden = false;
    dom.previewPdf.hidden = true;
    dom.btnProcess.disabled = true;
  }

  // ══════════════════════════════════════════════════════
  //  PROCESS TICKET (Step 1 → 2)
  // ══════════════════════════════════════════════════════

  dom.uploadForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    if (!selectedFile) {
      showToast("Selecciona un archivo primero.", "error");
      return;
    }

    // UI: loading state
    setProcessLoading(true);

    try {
      const formData = new FormData();
      formData.append("ticket", selectedFile);

      const response = await fetch("/api/process", {
        method: "POST",
        body: formData,
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Error desconocido al procesar el ticket.");
      }

      if (!result.success) {
        throw new Error(result.error || "No se pudieron extraer los datos.");
      }

      // Populate results form
      populateResults(result.data);

      // Navigate to step 2
      goToStep(2);
    } catch (error) {
      console.error("Error procesando ticket:", error);
      showToast(error.message, "error");

      // If we got partial data in a 502 response, still populate
      if (error.data) {
        populateResults(error.data);
        goToStep(2);
      }
    } finally {
      setProcessLoading(false);
    }
  });

  function setProcessLoading(loading) {
    dom.btnProcess.disabled = loading;
    dom.btnProcess.classList.toggle("btn--loading", loading);
    dom.btnProcessText.textContent = loading
      ? "Procesando..."
      : "Procesar ticket";
    dom.btnProcessSpinner.hidden = !loading;

    if (!loading && selectedFile) {
      dom.btnProcess.disabled = false;
    }
  }

  // ─── Populate results from extracted data ───
  function populateResults(data) {
    // nombre_comercio
    if (data.nombre_comercio !== null && data.nombre_comercio !== undefined) {
      dom.inputNombre.value = data.nombre_comercio;
      dom.badgeNombre.hidden = true;
      dom.fieldNombre.classList.remove("field--null");
    } else {
      dom.inputNombre.value = "";
      dom.badgeNombre.hidden = false;
      dom.fieldNombre.classList.add("field--null");
    }

    // fecha
    if (data.fecha !== null && data.fecha !== undefined) {
      dom.inputFecha.value = data.fecha;
      dom.badgeFecha.hidden = true;
      dom.fieldFecha.classList.remove("field--null");
    } else {
      dom.inputFecha.value = "";
      dom.badgeFecha.hidden = false;
      dom.fieldFecha.classList.add("field--null");
    }

    // importe_total
    if (data.importe_total !== null && data.importe_total !== undefined) {
      dom.inputImporte.value = data.importe_total;
      dom.badgeImporte.hidden = true;
      dom.fieldImporte.classList.remove("field--null");
    } else {
      dom.inputImporte.value = "";
      dom.badgeImporte.hidden = false;
      dom.fieldImporte.classList.add("field--null");
    }
  }

  // ══════════════════════════════════════════════════════
  //  SAVE TO AIRTABLE (Step 2 → 3)
  // ══════════════════════════════════════════════════════

  dom.resultsForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    // Client-side validation
    const nombre = dom.inputNombre.value.trim();
    const fecha = dom.inputFecha.value;
    const importe = dom.inputImporte.value;

    if (!nombre) {
      showToast("El nombre del comercio es obligatorio.", "error");
      dom.inputNombre.focus();
      return;
    }

    if (!fecha) {
      showToast("La fecha es obligatoria.", "error");
      dom.inputFecha.focus();
      return;
    }

    if (!importe || isNaN(Number(importe)) || Number(importe) < 0) {
      showToast("El importe debe ser un número positivo.", "error");
      dom.inputImporte.focus();
      return;
    }

    // UI: loading state
    setSaveLoading(true);

    try {
      const response = await fetch("/api/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre_comercio: nombre,
          fecha: fecha,
          importe_total: Number(importe),
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        let errorMsg = result.error || "Error al guardar en Airtable.";
        if (result.details && Array.isArray(result.details)) {
          errorMsg += "\n• " + result.details.join("\n• ");
        }
        throw new Error(errorMsg);
      }

      if (!result.success) {
        throw new Error(result.error || "Error inesperado al guardar.");
      }

      // Show success
      dom.successRecordId.textContent = `ID: ${result.recordId}`;
      goToStep(3);
    } catch (error) {
      console.error("Error guardando:", error);
      showToast(error.message, "error");
    } finally {
      setSaveLoading(false);
    }
  });

  function setSaveLoading(loading) {
    dom.btnSave.disabled = loading;
    dom.btnSave.classList.toggle("btn--loading", loading);
    dom.btnSaveText.textContent = loading
      ? "Guardando..."
      : "Confirmar y guardar";
    dom.btnSaveSpinner.hidden = !loading;
  }

  // ══════════════════════════════════════════════════════
  //  NAVIGATION BUTTONS
  // ══════════════════════════════════════════════════════

  // Back to step 1
  dom.btnBack.addEventListener("click", () => {
    goToStep(1);
  });

  // New scan (reset everything)
  dom.btnNew.addEventListener("click", () => {
    clearFile();
    dom.inputNombre.value = "";
    dom.inputFecha.value = "";
    dom.inputImporte.value = "";
    dom.badgeNombre.hidden = true;
    dom.badgeFecha.hidden = true;
    dom.badgeImporte.hidden = true;
    dom.fieldNombre.classList.remove("field--null");
    dom.fieldFecha.classList.remove("field--null");
    dom.fieldImporte.classList.remove("field--null");
    goToStep(1);
  });

  // ══════════════════════════════════════════════════════
  //  TOAST NOTIFICATIONS
  // ══════════════════════════════════════════════════════

  function showToast(message, type = "error") {
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;

    const icon = type === "error" ? "✕" : "✓";

    toast.innerHTML = `
      <span class="toast__icon">${icon}</span>
      <span class="toast__message">${escapeHtml(message)}</span>
      <button class="toast__close" aria-label="Cerrar notificación">×</button>
    `;

    dom.toastContainer.appendChild(toast);

    // Close button
    const closeBtn = toast.querySelector(".toast__close");
    closeBtn.addEventListener("click", () => removeToast(toast));

    // Auto-dismiss after 6 seconds
    setTimeout(() => removeToast(toast), 6000);
  }

  function removeToast(toast) {
    if (!toast.parentNode) return;
    toast.classList.add("toast--leaving");
    toast.addEventListener("animationend", () => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    });
  }

  // ─── Utility: escape HTML ───
  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  // ─── Clear badges when user types in null fields ───
  dom.inputNombre.addEventListener("input", () => {
    if (dom.inputNombre.value.trim()) {
      dom.badgeNombre.hidden = true;
      dom.fieldNombre.classList.remove("field--null");
    }
  });

  dom.inputFecha.addEventListener("change", () => {
    if (dom.inputFecha.value) {
      dom.badgeFecha.hidden = true;
      dom.fieldFecha.classList.remove("field--null");
    }
  });

  dom.inputImporte.addEventListener("input", () => {
    if (dom.inputImporte.value) {
      dom.badgeImporte.hidden = true;
      dom.fieldImporte.classList.remove("field--null");
    }
  });
})();
