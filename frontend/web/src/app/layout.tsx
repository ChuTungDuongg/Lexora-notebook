import type { Metadata } from "next";
import { JetBrains_Mono, Be_Vietnam_Pro } from "next/font/google";
import { LocaleProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";
import "./globals.css";

const vietnam = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-vietnam",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const FAVICON_VERSION = "lexora-1";

export const metadata: Metadata = {
  title: "Lexora — Không gian đọc song ngữ & nghiên cứu có dẫn chứng",
  description:
    "Đọc tài liệu PDF song ngữ, dịch theo ngữ cảnh và hỏi đáp AI có dẫn chứng trực tiếp về đúng đoạn nguồn.",
  icons: {
    icon: [
      {
        url: `/lexora-icon.svg?v=${FAVICON_VERSION}`,
        type: "image/svg+xml",
      },
      {
        url: `/icon-32.png?v=${FAVICON_VERSION}`,
        type: "image/png",
        sizes: "32x32",
      },
      {
        url: `/icon-16.png?v=${FAVICON_VERSION}`,
        type: "image/png",
        sizes: "16x16",
      },
      {
        url: `/favicon.ico?v=${FAVICON_VERSION}`,
        sizes: "any",
      },
    ],
    shortcut: [
      {
        url: `/favicon.ico?v=${FAVICON_VERSION}`,
        type: "image/x-icon",
      },
    ],
    apple: [
      {
        url: `/apple-touch-icon.png?v=${FAVICON_VERSION}`,
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${vietnam.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-canvas text-ink antialiased selection:bg-primary-soft selection:text-ink">
        <LocaleProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
