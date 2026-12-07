import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * 企业微信扫码登录的二维码。
 *
 * SSO 有时直接给一张图（data:image/...），更多时候只给一串内容（扫码页链接或一次性票据），
 * 所以两种都接：有图用图，没图本地用 qrcode 画。不把内容发去第三方渲染，扫码页里带着一次性票据。
 */
interface Props {
  /** 二维码要编码的内容 */
  payload?: string;
  /** SSO 直接给图时优先用它 */
  image?: string;
  size?: number;
  className?: string;
}

export default function SsoQr({ payload, image, size = 168, className }: Props) {
  const [src, setSrc] = useState<string | null>(image ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (image) {
      setSrc(image);
      setFailed(false);
      return;
    }
    if (!payload) {
      setSrc(null);
      return;
    }
    let alive = true;
    void QRCode.toDataURL(payload, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' })
      .then(url => {
        if (!alive) return;
        setSrc(url);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setSrc(null);
        setFailed(true);
      });
    return () => { alive = false; };
  }, [payload, image, size]);

  if (failed) {
    return (
      <div className={className} style={{ width: size, height: size }}>
        <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-300 p-2 text-center text-[11px] text-slate-500 dark:border-slate-600 dark:text-slate-400">
          二维码生成失败，请改用短信验证码
        </div>
      </div>
    );
  }

  if (!src) {
    return (
      <div className={className} style={{ width: size, height: size }}>
        <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-300 text-[11px] text-slate-500 dark:border-slate-600 dark:text-slate-400">
          正在取二维码…
        </div>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt="企业微信扫码登录二维码"
      width={size}
      height={size}
      className={className}
    />
  );
}
