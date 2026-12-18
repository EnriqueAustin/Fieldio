import Link from "next/link";

export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <p className={`text-center text-xs text-slate-500 ${className}`}>
      <Link href="/privacy" className="underline-offset-2 hover:underline">
        Privacy notice
      </Link>
      <span aria-hidden="true"> · </span>
      <Link href="/terms" className="underline-offset-2 hover:underline">
        Terms of service
      </Link>
    </p>
  );
}
