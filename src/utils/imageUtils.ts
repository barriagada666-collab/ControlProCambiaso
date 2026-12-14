export interface CompressImageOptions {
  /** Lado máximo (px) de la imagen resultante. */
  maxDimension?: number;
  /** Tamaño máximo del data URL resultante, en caracteres. */
  maxBytes?: number;
  /** Calidad inicial JPEG (0-1). */
  quality?: number;
}

const DEFAULT_OPTIONS: Required<CompressImageOptions> = {
  maxDimension: 256,
  maxBytes: 120_000,
  quality: 0.8,
};

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;

/**
 * Lee una imagen, la redimensiona y comprime a JPEG para que quepa en localStorage.
 * Rechaza archivos que no sean imágenes o que superen 10 MB.
 */
export const fileToCompressedDataUrl = (file: File, options: CompressImageOptions = {}): Promise<string> => {
  const { maxDimension, maxBytes, quality } = { ...DEFAULT_OPTIONS, ...options };

  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('El archivo debe ser una imagen (PNG o JPG).'));
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      reject(new Error('La imagen supera los 10 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('La imagen está dañada o no es compatible.'));
      image.onload = () => {
        try {
          const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('El navegador no soporta procesamiento de imágenes.'));
            return;
          }
          // Fondo blanco: los PNG con transparencia se ven bien al pasar a JPEG.
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(image, 0, 0, width, height);

          let attemptQuality = quality;
          let dataUrl = canvas.toDataURL('image/jpeg', attemptQuality);
          while (dataUrl.length > maxBytes && attemptQuality > 0.3) {
            attemptQuality = Math.max(0.3, attemptQuality - 0.15);
            dataUrl = canvas.toDataURL('image/jpeg', attemptQuality);
          }
          if (dataUrl.length > maxBytes) {
            reject(new Error('La imagen no se pudo comprimir lo suficiente. Usa una más pequeña.'));
            return;
          }
          resolve(dataUrl);
        } catch {
          reject(new Error('No se pudo procesar la imagen.'));
        }
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
};
