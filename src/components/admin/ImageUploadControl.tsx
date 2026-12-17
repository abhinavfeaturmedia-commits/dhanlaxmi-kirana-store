import React, { useId, useRef, useState } from 'react';
import { ImagePlus, Loader2, Sparkles, Upload } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { compressImageToWebp, formatBytesCompact } from '../../utils/imageCompression';
import { SelectDropdown } from '../ui/SelectDropdown';

export interface ImagePresetOption {
  url: string;
  label: string;
}

interface ImageUploadControlProps {
  label: string;
  value: string;
  onChange: (nextUrl: string) => void;
  folder: 'products' | 'categories' | 'banners';
  presets?: ImagePresetOption[];
  maxDimension?: number;
  targetMaxBytes?: number;
}

export const ImageUploadControl: React.FC<ImageUploadControlProps> = ({
  label,
  value,
  onChange,
  folder,
  presets = [],
  maxDimension = 1000,
  targetMaxBytes = 140 * 1024,
}) => {
  const { uploadMediaImage, showToast } = useStore();
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMessage('Please pick a valid photo file (JPG, PNG, or WebP).');
      return;
    }

    setUploading(true);
    setErrorMessage('');
    setStatusMessage(`Shrinking ${file.name} (${formatBytesCompact(file.size)}) for fast mobile loading...`);

    try {
      const compressed = await compressImageToWebp(file, {
        maxDimension,
        targetMaxBytes,
      });
      const uploaded = await uploadMediaImage(compressed.blob, folder);
      onChange(uploaded.url);
      const summary = `Uploaded ${formatBytesCompact(compressed.compressedBytes)} WebP (shrunk from ${formatBytesCompact(compressed.originalBytes)})`;
      setStatusMessage(summary);
      showToast('Photo uploaded to Cloudflare R2!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Photo upload failed. Please try again.';
      setErrorMessage(msg);
      setStatusMessage('');
      showToast(msg);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-xs font-semibold text-neutral-700">
          {label}
        </label>
        <span className="text-[11px] font-medium text-neutral-500">Auto-WebP (&le; 140 KB)</span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!uploading) {
            void handleFile(e.dataTransfer.files?.[0]);
          }
        }}
        className={`rounded-2xl border p-2.5 transition-colors flex flex-col sm:flex-row sm:items-center gap-3 ${
          dragging
            ? 'border-[#0C831F] bg-[#F0F9F1]'
            : 'border-[#DCE1EA] bg-[#F8FAFC]'
        }`}
      >
        <div className="w-14 h-14 rounded-xl bg-white border border-[#EAECEF] overflow-hidden shrink-0 flex items-center justify-center">
          {value ? (
            <img
              src={value}
              alt={`${label} preview`}
              width={56}
              height={56}
              decoding="async"
              className="w-full h-full object-cover"
            />
          ) : (
            <ImagePlus className="w-5 h-5 text-neutral-400" aria-hidden="true" />
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              id={inputId}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="apple-btn inline-flex items-center gap-1.5 rounded-full bg-neutral-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-neutral-800 min-h-[34px] cursor-pointer disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
            </button>

            {presets.length > 0 && (
              <div className="flex-1 min-w-[170px]">
                <SelectDropdown
                  value={presets.some((p) => p.url === value) ? value : ''}
                  onChange={onChange}
                  ariaLabel={`${label} preset`}
                  placeholder="Or pick quick preset..."
                  size="sm"
                  className="w-full"
                  options={presets.map((p) => ({ value: p.url, label: p.label }))}
                />
              </div>
            )}
          </div>

          <p className="text-[11px] text-neutral-500 flex items-center gap-1 truncate">
            <Sparkles className="w-3 h-3 text-[#0C831F] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Drag &amp; drop a camera photo or pick a file — stored fast on Cloudflare R2
            </span>
          </p>
        </div>
      </div>

      <div aria-live="polite" role="status" className="min-h-[16px]">
        {errorMessage ? (
          <p className="text-[11px] font-semibold text-red-600">{errorMessage}</p>
        ) : statusMessage ? (
          <p className="text-[11px] font-semibold text-[#0C831F]">{statusMessage}</p>
        ) : null}
      </div>
    </div>
  );
};
