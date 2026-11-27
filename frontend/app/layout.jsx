import "@fontsource-variable/instrument-sans";
import "@fontsource/instrument-serif";
import "./style.css";

export const metadata = {
  title: "Clinic Desk",
  description: "Clinic schedule and voice reception",
};

export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
