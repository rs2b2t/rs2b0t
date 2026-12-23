export function readVariants(data: { g1(): number; g2(): number }, withVarp: boolean) {
    const id = () => {
        const value = data.g2();
        return value === 65535 ? -1 : value;
    };
    const multivarbit = id();
    const multivarp = withVarp ? id() : -1;
    const variants = Array.from({ length: data.g1() + 1 }, id);
    return { multivarbit, multivarp, variants };
}
