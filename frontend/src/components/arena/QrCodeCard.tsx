import { Check, Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { generateQrMatrix } from '../../lib/qr-code';
import { Button } from '../ui/Button';

export interface QrCodeCardProps {
  readonly url: string;
  readonly matchId: string;
  readonly size?: 'md' | 'lg';
}

const QUIET_ZONE_MODULES = 4;

export function QrCodeCard({ url, matchId, size = 'md' }: QrCodeCardProps) {
  const [copied, setCopied] = useState(false);

  const matrix = useMemo(() => {
    try {
      return generateQrMatrix(url);
    } catch {
      return null;
    }
  }, [url]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts.
    }
  };

  const qrDimension = size === 'lg' ? 256 : 184;
  const viewBoxSize = matrix ? matrix.length + QUIET_ZONE_MODULES * 2 : 0;

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      {matrix ? (
        <div className="rounded-2xl border-2 border-[#1D1628] bg-white p-2.5 shadow-[4px_4px_0px_#1D1628]">
          <svg
            width={qrDimension}
            height={qrDimension}
            viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
            role="img"
            aria-label={`QR code to join match ${matchId}`}
            shapeRendering="crispEdges"
            data-qr-url={url}
            className="max-w-full h-auto"
          >
            <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
            {matrix.map((row, r) =>
              row.map((dark, c) =>
                dark ? (
                  <rect
                    key={`${r}-${c}`}
                    x={c + QUIET_ZONE_MODULES}
                    y={r + QUIET_ZONE_MODULES}
                    width={1}
                    height={1}
                    fill="#1D1628"
                  />
                ) : null,
              ),
            )}
          </svg>
        </div>
      ) : null}

      <div className="space-y-1">
        <p className="text-xs font-bold text-[#544C63] uppercase tracking-wider">Match Code</p>
        <p className="inline-block rounded-xl border-2 border-[#1D1628] bg-[#FFF0D6] px-4 py-1.5 font-mono text-lg font-extrabold tracking-wider text-[#1D1628] tabular-nums sm:text-xl">
          {matchId}
        </p>
      </div>

      <Button
        variant="secondary"
        size="sm"
        onClick={() => void copyLink()}
        leftIcon={
          copied ? (
            <Check className="h-3.5 w-3.5 text-[#1FA971]" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )
        }
      >
        {copied ? 'Join link copied!' : 'Copy student join link'}
      </Button>
    </div>
  );
}
