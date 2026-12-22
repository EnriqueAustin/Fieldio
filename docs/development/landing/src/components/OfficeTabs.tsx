import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type OfficeView = {
  id: string;
  label: string;
  caption: string;
  img: { src: string; srcset: string; width: number; height: number; alt: string };
};

export default function OfficeTabs({ views }: { views: OfficeView[] }) {
  return (
    <Tabs defaultValue={views[0].id} className="flex flex-col gap-6">
      <div className="-mx-5 overflow-x-auto px-5 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <TabsList aria-label="Office screens">
          {views.map((v) => (
            <TabsTrigger key={v.id} value={v.id}>
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {views.map((v) => (
        <TabsContent key={v.id} value={v.id} className="flex flex-col gap-5">
          <p className="max-w-[60ch] text-lg leading-relaxed text-white/80">{v.caption}</p>
          <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-white ring-1 ring-white/10 sm:aspect-auto">
            <img
              src={v.img.src}
              srcSet={v.img.srcset}
              sizes="(min-width: 1280px) 1200px, (min-width: 640px) 100vw, 190vw"
              width={v.img.width}
              height={v.img.height}
              alt={v.img.alt}
              loading="lazy"
              decoding="async"
              className="-ml-[28%] block h-auto w-[190%] max-w-none sm:ml-0 sm:w-full"
            />
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}
