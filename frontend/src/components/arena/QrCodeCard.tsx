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
        <div className="rounded-2xl bg-white p-2 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.75)]">
          <svg
            width={qrDimension}
            height={qrDimension}
            viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
            role="img"
            aria-label={`QR code to join match ${matchId}`}
            shapeRendering="crispEdges"
            data-qr-url={url}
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
                    fill="#000000"
                  />
                ) : null,
              ),
            )}
          </svg>
        </div>
      ) : null}

      <div className="space-y-1">
        <p className="text-xs font-medium text-slate-400">Match code</p>
        <p className="font-mono text-lg font-bold tracking-wider text-cyan-200 tabular-nums sm:text-xl">
          {matchId}
        </p>
      </div>

      <Button
        variant="secondary"
        size="sm"
        onClick={() => void copyLink()}
        leftIcon={
          copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-300" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )
        }
      >
        {copied ? 'Join link copied' : 'Copy student join link'}
      </Button>
    </div>
  );
}
