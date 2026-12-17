import React from 'react';
import cambiasoLogoGold from '../../assets/branding/cambiaso-logo-gold.png';

interface BrandLogoProps {
  compact?: boolean;
  showSubtitle?: boolean;
  centered?: boolean;
}

/** Logotipo oficial Cambiaso (Desde 1875) en variantes completa y emblema compacto. */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  compact = false,
  showSubtitle = true,
  centered = true,
}) => {
  if (compact) {
    return (
      <div
        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border shadow-xs mx-auto"
        style={{ backgroundColor: '#082840', borderColor: '#c8a878' }}
        aria-label="Emblema Cambiaso Desde 1875"
      >
        <svg viewBox="0 0 64 64" className="w-7 h-7" fill="none" stroke="#c8a878" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M51 24A21 21 0 1 0 51 40" />
          <path d="M46 27A15 15 0 1 0 46 37" />
          <path d="M32 18C35.5 23 35.5 29 32 34C28.5 29 28.5 23 32 18Z" />
          <path d="M29 36C24 31 19 31 16 34C19 38 24 39 29 36Z" />
          <path d="M35 36C40 31 45 31 48 34C45 38 40 39 35 36Z" />
        </svg>
      </div>
    );
  }

  return (
    <div className={`flex flex-col select-none w-full ${centered ? 'items-center text-center' : 'items-start text-left'}`}>
      <img
        src={cambiasoLogoGold}
        alt="Cambiaso Desde 1875"
        className="h-12 w-auto object-contain block"
      />
      {showSubtitle && (
        <span
          className="mt-1.5 pt-1 border-t text-[9px] font-extrabold uppercase tracking-[0.2em] whitespace-nowrap"
          style={{ color: '#c8a878', borderTopColor: 'rgba(200,168,120,0.28)' }}
        >
          Control de Asistencia
        </span>
      )}
    </div>
  );
};
