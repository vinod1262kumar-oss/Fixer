import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

interface AuthImageProps {
  src: string;
  alt: string;
  authToken: string | null;
  className?: string;
}

export const AuthImage: React.FC<AuthImageProps> = ({ src, alt, authToken, className = '' }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!src) {
      setFailed(true);
      return;
    }

    if (!src.startsWith('/api/')) {
      setObjectUrl(src);
      setFailed(false);
      return;
    }

    if (!authToken) {
      setFailed(true);
      return;
    }

    fetch(src, {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    })
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then(blob => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src, authToken]);

  if (failed || !objectUrl) {
    return (
      <div className="flex items-center justify-center gap-1.5 p-4 rounded-xl bg-[#F4F7F1] border border-[#DDE6D6] text-[11px] text-[#5B6F4C]">
        <ImageIcon className="w-3.5 h-3.5" />
        <span>{failed ? 'Screenshot unavailable' : 'Loading screenshot...'}</span>
      </div>
    );
  }

  return <img src={objectUrl} alt={alt} className={className} />;
};
