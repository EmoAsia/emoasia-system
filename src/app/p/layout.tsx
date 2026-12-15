/** Trang chương trình cho khách: không có thanh menu của app, không cho Google index */
export const metadata = { robots: { index: false, follow: false } };

export default function ProgramLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
