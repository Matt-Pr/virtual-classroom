import { useEffect, useState } from "react";

interface PageImage {
  key: string;
  url: string;
  pages: number;
}

export default function SlidePage({ url, token, mime, page, onReady }: {
  url: string;
  token: string;
  mime: string;
  page: number;
  onReady: (page: number, count: number, ratio: number) => void;
}) {
  const pdf = mime === "application/pdf";
  const pageUrl = pdf ? `${url}/pages/${page}` : url;
  const [image, setImage] = useState<PageImage | null>(null);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setImage(null);
    setFailure("");
    void (async () => {
      try {
        const response = await fetch(pageUrl, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          if (body.error === "pdf_busy") throw new Error("سرور در حال آماده‌سازی صفحات دیگر است.");
          if (body.error === "pdf_page_not_found") throw new Error("این صفحه در فایل وجود ندارد.");
          throw new Error("صفحه آماده نشد. دوباره تلاش کنید.");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith("image/")) throw new Error("پاسخ نمایشگر فایل معتبر نیست.");
        objectUrl = URL.createObjectURL(blob);
        setImage({
          key: pageUrl,
          url: objectUrl,
          pages: pdf ? Math.max(page, Number(response.headers.get("X-Pdf-Pages")) || 1) : 1,
        });
      } catch (error) {
        if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : "صفحه آماده نشد.");
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pageUrl, token, pdf, page, retry]);

  const current = image?.key === pageUrl && !failure ? image : null;
  return (
    <>
      {current && <img key={current.url} className="slide-content" src={current.url} alt={pdf ? `صفحه ${page.toLocaleString("fa-IR")}` : "اسلاید ارائه"}
        draggable={false} decoding="async"
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalHeight) onReady(pdf ? page : 1, current.pages, naturalWidth / naturalHeight);
        }}
        onError={() => setFailure("تصویر صفحه باز نشد.")} />}
      {!current && <div className="presentation-loading" role={failure ? "alert" : "status"}>
        {failure ? <div><p>{failure}</p><button type="button" className="presentation-button" onClick={() => { setImage(null); setRetry((n) => n + 1); }}>تلاش دوباره</button></div>
          : "در حال آماده‌سازی صفحه…"}
      </div>}
    </>
  );
}
