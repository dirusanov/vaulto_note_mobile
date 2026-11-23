/**
 * A spoken name for an ink colour, so screen readers say "Dark blue" instead
 * of "#3949AB". Pure (no imports) so it runs under node tests.
 */
export type ColorFamily =
    | 'black' | 'gray' | 'white' | 'brown' | 'red' | 'orange' | 'yellow'
    | 'lime' | 'green' | 'teal' | 'cyan' | 'blue' | 'indigo' | 'purple' | 'pink';
export type ColorShade = 'light' | 'dark' | null;

export interface ColorNameParts {
    family: ColorFamily;
    shade: ColorShade;
}

const parseHex = (hex: string): [number, number, number] | null => {
    const raw = hex.trim().replace(/^#/, '');
    const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw.slice(0, 6);
    if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
    const value = parseInt(full, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

export const colorNameParts = (hex: string): ColorNameParts | null => {
    const rgb = parseHex(hex);
    if (!rgb) return null;
    const [r, g, b] = rgb.map((v) => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (d !== 0) {
        if (max === r) h = 60 * (((g - b) / d) % 6);
        else if (max === g) h = 60 * ((b - r) / d + 2);
        else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;

    if (s < 0.15 || d < 0.08) {
        if (l < 0.18) return { family: 'black', shade: null };
        if (l > 0.94) return { family: 'white', shade: null };
        return { family: 'gray', shade: l > 0.6 ? 'light' : l < 0.4 ? 'dark' : null };
    }
    // Low-lightness oranges and reds read as brown.
    if (h >= 10 && h < 45 && (l < 0.4 || s < 0.45)) {
        return { family: 'brown', shade: l > 0.55 ? 'light' : null };
    }
    let family: ColorFamily;
    if (h < 12 || h >= 345) family = 'red';
    else if (h < 40) family = 'orange';
    else if (h < 62) family = 'yellow';
    else if (h < 85) family = 'lime';
    else if (h < 160) family = 'green';
    else if (h < 180) family = 'teal';
    else if (h < 198) family = 'cyan';
    else if (h < 225) family = 'blue';
    else if (h < 255) family = 'indigo';
    else if (h < 290) family = 'purple';
    else family = 'pink';
    // Perceived brightness, so a saturated cyan is not "dark" and a deep red is.
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const shade: ColorShade = luma < 0.3 ? 'dark' : luma > 0.85 ? 'light' : null;
    return { family, shade };
};
