import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Globe, LinkSimple, WarningCircle } from '@phosphor-icons/react';
import type { EngineSnapshot } from '@shared/types';
import { registerPairCodeOnCloud } from '@/lib/cloudDownloader';
import { getSiphonClient } from '@/lib/siphonClient';

interface PairPhoneViewProps {
  snapshot: EngineSnapshot;
  onToast: (msg: string) => void;
}

export const PairPhoneView: React.FC<PairPhoneViewProps> = ({ snapshot, onToast }) => {
  const client = getSiphonClient();
  const { settings } = snapshot;
  const remoteTunnel = snapshot.remoteTunnel || { status: 'off' as const };

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);

  // Start the Remote HTTPS Tunnel automatically when opening "Link a phone"
  useEffect(() => {
    if (remoteTunnel.status === 'off') {
      void client.startRemoteTunnel();
    }
  }, [remoteTunnel.status, client]);

  const magicPairLink =
    remoteTunnel.status === 'online' && remoteTunnel.url && settings.bridgeToken
      ? `https://siphon.kingsleyaremu.com/?bridge=${encodeURIComponent(remoteTunnel.url)}&token=${encodeURIComponent(settings.bridgeToken)}`
      : null;

  useEffect(() => {
    let active = true;
    if (!magicPairLink) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(magicPairLink, {
      width: 280,
      margin: 1,
      color: { dark: '#10146B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [magicPairLink]);

  useEffect(() => {
    let active = true;
    if (remoteTunnel.status !== 'online' || !remoteTunnel.url || !settings.bridgeToken) {
      setPairCode(null);
      return;
    }
    setCodeLoading(true);
    registerPairCodeOnCloud(remoteTunnel.url, settings.bridgeToken)
      .then((res) => {
        if (!active) return;
        setPairCode(res.ok && res.code ? res.code : null);
      })
      .finally(() => {
        if (active) setCodeLoading(false);
      });
    return () => {
      active = false;
    };
  }, [remoteTunnel.status, remoteTunnel.url, settings.bridgeToken]);

  const chars = (pairCode || '').padEnd(6, ' ').slice(0, 6).split('');

  return (
    <main className="relative z-10 flex-1 overflow-y-auto px-5 sm:px-10 pt-2 pb-16 flex items-center justify-center">
      <div className="max-w-[860px] w-full grid grid-cols-1 md:grid-cols-[auto_1fr] gap-8 md:gap-12 items-center">
        {/* Left: QR card */}
        <div className="mx-auto md:mx-0 w-[260px] sm:w-[290px] aspect-square bg-white rounded-[28px] p-5 shadow-[0_0_0_3px_#1D28E0,0_20px_48px_-24px_rgba(16,20,107,0.35)] flex items-center justify-center">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Scan with your phone or iPad camera to link Siphon"
              className="w-full h-full object-contain rounded-xl"
            />
          ) : remoteTunnel.status === 'error' ? (
            <div className="text-center space-y-3 px-2">
              <WarningCircle size={36} className="text-[#D92D2D] mx-auto" />
              <p className="text-[14.5px] text-[#3D4190]">
                {remoteTunnel.error || 'Could not start connection link.'}
              </p>
              <button
                type="button"
                onClick={() => client.startRemoteTunnel()}
                className="paint-btn paint-btn-sm"
              >
                Try again
              </button>
            </div>
          ) : (
            <div className="text-center space-y-2.5 text-[#3D4190]">
              <Globe size={34} className="text-[#1D28E0] mx-auto animate-pulse" />
              <div className="text-[15px] font-semibold">Getting your link ready...</div>
            </div>
          )}
        </div>

        {/* Right: plain-English steps + 6-character code */}
        <div className="space-y-5 text-center md:text-left">
          <div className="space-y-2">
            <h1 className="font-display text-[36px] sm:text-[48px] text-[#10146B]">
              Point your phone at this
            </h1>
            <p className="text-[17.5px] leading-relaxed text-[#10146B]/85 max-w-[44ch] mx-auto md:mx-0">
              Open the camera on your phone or iPad and scan the code. Anything you save there will use this PC.
            </p>
          </div>

          {pairCode ? (
            <div className="space-y-2">
              <div className="text-[14.5px] font-semibold text-[#3D4190]">
                No camera? Open <span className="text-[#10146B]">siphon.kingsleyaremu.com</span> and type:
              </div>
              <div
                className="inline-flex items-center gap-2"
                aria-label={`Pairing code ${pairCode.split('').join(' ')}`}
              >
                {chars.map((c, idx) => (
                  <b
                    key={idx}
                    className={`w-[48px] sm:w-[54px] h-[60px] sm:h-[66px] rounded-2xl bg-white shadow-[inset_0_0_0_2.5px_#10146B] grid place-items-center text-[28px] sm:text-[31px] font-bold text-[#10146B] ${
                      idx === 2 ? 'mr-2.5' : ''
                    }`}
                  >
                    {c}
                  </b>
                ))}
              </div>
            </div>
          ) : !codeLoading && magicPairLink ? (
            <p className="text-[14.5px] text-[#3D4190]">
              Or copy the link below and open it on your phone or iPad to pair in one tap.
            </p>
          ) : null}

          {magicPairLink && (
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  client.copyText(magicPairLink);
                  onToast('Link copied — open it on your phone or iPad');
                }}
                className="paint-btn paint-btn-sm"
              >
                <LinkSimple size={17} weight="bold" />
                <span>Copy pair link</span>
              </button>
              {pairCode && (
                <button
                  type="button"
                  onClick={() => {
                    client.copyText(pairCode);
                    onToast(`Copied code ${pairCode}`);
                  }}
                  className="paint-btn paint-btn-sm"
                >
                  <Copy size={16} weight="bold" />
                  <span>Copy code</span>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  await client.stopRemoteTunnel();
                  onToast('Phone link turned off');
                }}
                className="paint-link text-[14.5px]"
              >
                Turn off
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
