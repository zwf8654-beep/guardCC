"use client";

import { useEffect, useRef } from "react";
import type { LocaleCode } from "@/i18n/messages";
import { isDialogBackdropEvent } from "./RepairDialog";

const shopUrl = "https://wzyp.cn/shop/WX4EWTT0";

export function ClaudeSubscriptionDialog({ locale, onClose }: { locale: LocaleCode; onClose: () => void }) {
  const zh = locale.startsWith("zh");
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropPointerDown = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previousFocus = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return <dialog ref={dialog} className="repair-dialog subscription-contact" aria-labelledby="subscription-contact-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onPointerDown={(event) => { backdropPointerDown.current = isDialogBackdropEvent(event); }}
    onClick={(event) => {
      if (backdropPointerDown.current && isDialogBackdropEvent(event)) onClose();
      backdropPointerDown.current = false;
    }}>
    <header className="repair-dialog__header">
      <h2 id="subscription-contact-title">{zh ? "Claude 订阅" : "Claude subscription"}</h2>
      <button type="button" className="repair-button repair-button--quiet" aria-label={zh ? "关闭" : "Close"} onClick={onClose}>×</button>
    </header>
    <div className="repair-dialog__body subscription-contact__body">
      <figure>
        {/* Frame the QR code and its white margin in the original contact card. */}
        <svg viewBox="540 868 276 276" width="276" height="276" role="img" aria-label={zh ? "海外集中客服微信二维码" : "Shop support WeChat QR code"}>
          <image href="/subscription-wechat.png" width="838" height="1170" />
        </svg>
        <figcaption>{zh ? "用微信扫一扫，联系海外集中客服" : "Scan with WeChat to contact shop support"}</figcaption>
      </figure>
      <a className="repair-button repair-button--primary" href={shopUrl} target="_blank" rel="noopener noreferrer">{zh ? "打开店铺" : "Open shop"} ↗</a>
    </div>
  </dialog>;
}
