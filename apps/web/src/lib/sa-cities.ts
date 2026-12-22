export type LatLng = [number, number];

// Larger cities and the metros' common suburb/town names, matched against a free-text address.
const SA_PLACES: { names: string[]; centre: LatLng }[] = [
    { names: ["durban", "umhlanga", "pinetown", "westville", "amanzimtoti", "ballito", "umlazi", "chatsworth", "kloof"], centre: [-29.8587, 31.0218] },
    { names: ["pietermaritzburg"], centre: [-29.6006, 30.3794] },
    { names: ["richards bay"], centre: [-28.783, 32.0377] },
    { names: ["cape town", "bellville", "century city", "claremont", "sea point", "durbanville", "somerset west", "table view"], centre: [-33.9249, 18.4241] },
    { names: ["stellenbosch"], centre: [-33.9321, 18.8602] },
    { names: ["paarl"], centre: [-33.7342, 18.9621] },
    { names: ["george"], centre: [-33.963, 22.4617] },
    { names: ["gqeberha", "port elizabeth", "humewood"], centre: [-33.9608, 25.6022] },
    { names: ["east london", "buffalo city"], centre: [-33.0153, 27.9116] },
    { names: ["bloemfontein"], centre: [-29.0852, 26.1596] },
    { names: ["kimberley"], centre: [-28.7282, 24.7499] },
    { names: ["polokwane"], centre: [-23.9045, 29.4689] },
    { names: ["mbombela", "nelspruit"], centre: [-25.4753, 30.9694] },
    { names: ["rustenburg"], centre: [-25.6676, 27.2421] },
    { names: ["pretoria", "tshwane", "centurion", "midrand"], centre: [-25.7479, 28.2293] },
    { names: ["johannesburg", "sandton", "randburg", "roodepoort", "soweto", "germiston", "boksburg", "benoni", "kempton park", "alberton"], centre: [-26.2041, 28.0473] },
];

const FALLBACK: LatLng = [-28.5, 24.7];

/** Map centre for a free-text company address; the middle of South Africa when no town is recognised. */
export function centreForAddress(address?: string | null): { centre: LatLng; zoom: number } {
    const text = (address ?? "").toLowerCase();
    for (const place of SA_PLACES) {
        if (place.names.some((name) => text.includes(name))) return { centre: place.centre, zoom: 10 };
    }
    return { centre: FALLBACK, zoom: 5 };
}
