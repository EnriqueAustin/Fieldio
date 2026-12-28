const PHONE = { widths: [240, 400, 720, 1080], fallback: 400, width: 1170, height: 2532 };
const DESKTOP = { widths: [800, 1200, 1800, 2400], fallback: 1200, width: 2880, height: 1800 };

type ScreenshotProps = Omit<React.ComponentProps<"img">, "src" | "srcSet"> & { name: string; alt: string; sizes: string; eager?: boolean };

/** An app screenshot from public/site (see scripts/site-images.mjs). Served as files, so the server never resizes images. */
export function Screenshot({ name, alt, eager = false, ...props }: ScreenshotProps) {
    const { widths, fallback, width, height } = name.startsWith("desktop-") ? DESKTOP : PHONE;
    return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
            srcSet={widths.map((w) => `/site/${name}-${w}.webp ${w}w`).join(", ")}
            src={`/site/${name}-${fallback}.webp`}
            width={width}
            height={height}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            decoding="async"
            {...props}
        />
    );
}

type PhoneProps = { name: string; alt: string; sizes: string; className?: string; eager?: boolean; compact?: boolean };

export function Phone({ name, alt, sizes, className = "", eager, compact = false }: PhoneProps) {
    return (
        <div className={`${compact ? "rounded-[1.4rem] p-1.5" : "rounded-frame p-2.5"} bg-ink shadow-[0_30px_60px_-30px_rgb(15_23_42/0.45)] ${className}`}>
            <Screenshot
                name={name}
                alt={alt}
                sizes={sizes}
                eager={eager}
                className={`block h-auto w-full bg-white ${compact ? "rounded-[1rem]" : "rounded-frame-inner"}`}
            />
        </div>
    );
}
