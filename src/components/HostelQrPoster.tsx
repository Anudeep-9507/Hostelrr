import React from 'react';
import { QRCodeSVG } from 'qrcode.react';

const TRANSPARENT_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

interface HostelQrPosterProps {
  hostelName: string;
  joinUrl: string;
  posterRef: React.RefObject<HTMLDivElement | null>;
  /** Base64 data URL of the logo — fetched by parent to avoid CORS in html-to-image */
  logoBase64: string | null;
}

/**
 * Off-screen printable poster — captured by html-to-image (1080×1350).
 * Outer shell: 0×0 overflow-hidden, invisible. Inner div = capture target.
 */
export default function HostelQrPoster({ hostelName, joinUrl, posterRef, logoBase64 }: HostelQrPosterProps) {
  return (
    <div
      style={{
        position: 'absolute',
        top: 0, left: 0,
        width: 0, height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: -1,
      }}
    >
      {/* ── Capture root ── */}
      <div
        ref={posterRef}
        style={{
          width: '1080px',
          height: '1350px',
          backgroundColor: '#EEF2FF',        /* light lavender-white bg */
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '70px 80px 60px',
          fontFamily: '"Manrope", ui-sans-serif, system-ui, sans-serif',
          boxSizing: 'border-box',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* ── 4 border bars ── */}
        {/* Top — thick */}
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '10px', background: '#1D4ED8' }} />
        {/* Bottom — thick */}
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '10px', background: '#1D4ED8' }} />
        {/* Left — thin */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: '4px', background: '#1D4ED8' }} />
        {/* Right — thin */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '4px', background: '#1D4ED8' }} />

        {/* ── Header: logo + wordmark + subtitle + divider ── */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
          {/* Logo row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '22px' }}>
            {logoBase64 ? (
              <img
                src={logoBase64}
                alt="Hostelrr Logo"
                style={{ width: '96px', height: '96px', borderRadius: '20px', objectFit: 'cover', flexShrink: 0 }}
              />
            ) : (
              <div style={{
                width: '96px', height: '96px', background: '#1D4ED8',
                borderRadius: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <span style={{ color: '#fff', fontSize: '46px', fontWeight: '800' }}>H</span>
              </div>
            )}
            <span style={{
              fontSize: '82px',
              fontWeight: '800',
              color: '#1D4ED8',
              letterSpacing: '-2px',
              lineHeight: 1,
            }}>
              Hostelrr
            </span>
          </div>

          {/* Subtitle */}
          <div style={{ fontSize: '26px', color: '#64748B', fontWeight: '600', letterSpacing: '0.4px' }}>
            Smart Hostel Management
          </div>

          {/* Short divider */}
          <div style={{ width: '80px', height: '4px', background: '#1D4ED8', borderRadius: '99px' }} />
        </div>

        {/* ── CTA heading ── */}
        <div style={{ textAlign: 'center' }}>
          {/* Minimized "Scan to Join Hostel" */}
          <div style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'center',
            gap: '10px',
            whiteSpace: 'nowrap',
            fontSize: '34px',
            fontWeight: '400',
            letterSpacing: '-0.5px',
            lineHeight: 1.2,
          }}>
            <span style={{ color: '#0F172A' }}>Scan</span>
            <span style={{ color: '#0F172A' }}> to Join</span>
            <span style={{ fontSize: '40px', fontWeight: '700', color: '#1D4ED8' }}>
              {hostelName}
            </span>
          </div>
        </div>

        {/* ── QR card ── */}
        <div style={{
          background: '#FFFFFF',
          borderRadius: '28px',
          padding: '44px 60px',
          border: '1.5px solid #E2E8F0',
          boxShadow: '0 4px 6px -1px rgba(0,0,0,0.06), 0 10px 36px -6px rgba(0,0,0,0.10)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '24px',
          width: '780px',
        }}>
          <div style={{ position: 'relative', width: '520px', height: '520px' }}>
            <QRCodeSVG
              value={joinUrl}
              size={520}
              level="H"
              includeMargin={true}
              fgColor="#0F172A"
              bgColor="#FFFFFF"
              imageSettings={{
                src: TRANSPARENT_PIXEL,
                height: 96,
                width: 96,
                excavate: true,
              }}
            />
            <div
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                width: '96px',
                height: '96px',
                borderRadius: '9999px',
                backgroundColor: '#FFFFFF',
                border: '3px solid #DBEAFE',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '12px',
                boxSizing: 'border-box',
                pointerEvents: 'none',
              }}
            >
              {logoBase64 ? (
                <img
                  src={logoBase64}
                  alt="Hostelrr"
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: '9999px',
                    backgroundColor: '#1D4ED8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <span style={{ color: '#FFFFFF', fontSize: '36px', fontWeight: 800, lineHeight: 1 }}>H</span>
                </div>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#94A3B8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
            <span style={{ fontSize: '22px', color: '#94A3B8', fontWeight: '500', letterSpacing: '0.2px' }}>
              hostelrr.in
            </span>
          </div>
        </div>

        {/* ── Footer ── */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
          {/* "Powered by Hostelrr" inline */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
            <span style={{ fontSize: '24px', color: '#64748B', fontWeight: '400' }}>Powered by</span>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '28px', fontWeight: '800', background: 'linear-gradient(90deg, #1e3a8a 0%, #2563eb 48%, #06b6d4 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', WebkitTextFillColor: 'transparent', letterSpacing: '-0.5px' }}>Hostelrr</span>
              {/* Underline beneath "Hostelrr" */}
              <div style={{ width: '48px', height: '3px', background: '#1D4ED8', borderRadius: '99px' }} />
            </div>
          </div>

          {/* Contact email for demo */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontSize: '20px', color: '#64748B', fontWeight: '500' }}>
            <span>For free demo, contact</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style={{ color: '#059669' }}>
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.878-.788-1.487-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/>
              </svg>
              7330744800
            </span>
            <span>or hostelrr.support@gmail.com</span>
          </div>

        </div>

      </div>
    </div>
  );
}
