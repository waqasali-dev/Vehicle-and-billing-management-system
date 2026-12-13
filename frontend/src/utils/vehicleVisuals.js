// ==============================================================================
// 🏎️ VEHICLE VISUALS & BODY TYPE CONFIGURATION
// ==============================================================================
// Connects car body types to optimized alpha-transparent visual assets
// located in frontend/public/images/

export const VEHICLE_TYPES = [
    {
        id: 'Sedan',
        label: 'Sedan',
        subLabel: '4-Door / Saloon',
        image: '/images/Sedan.png',
        webp: '/images/Sedan.webp',
        badgeColor: '#1653B6',
        accentBg: 'rgba(28, 104, 227, 0.108)',
        borderColor: 'rgba(25, 93, 204, 0.36)',
        description: 'Standard passenger luxury & family saloons',
    },
    {
        id: 'SUV',
        label: 'SUV / Crossover',
        subLabel: 'Sport Utility',
        image: '/images/SUV.png',
        webp: '/images/SUV.webp',
        badgeColor: '#129167',
        accentBg: 'rgba(22, 179, 127, 0.108)',
        borderColor: 'rgba(22, 179, 127, 0.36)',
        description: 'Mid & full-size 4x4 SUVs and crossovers',
    },
    {
        id: 'Sports car',
        label: 'Sports Car',
        subLabel: 'Performance Coupe',
        image: '/images/Sports%20car.png',
        webp: '/images/Sports%20car.webp',
        badgeColor: '#B61616',
        accentBg: 'rgba(227, 28, 28, 0.108)',
        borderColor: 'rgba(204, 25, 25, 0.36)',
        description: 'High-performance sports coupes and roadsters',
    },
    {
        id: 'Pickup truck',
        label: 'Pickup Truck',
        subLabel: 'Utility / Bed',
        image: '/images/Pickup%20truck.png',
        webp: '/images/Pickup%20truck.webp',
        badgeColor: '#244A37',
        accentBg: 'rgba(46, 91, 68, 0.102)',
        borderColor: 'rgba(46, 91, 68, 0.45)',
        description: 'Light & heavy duty open-bed utility trucks',
    },
    {
        id: 'Van',
        label: 'Van / MPV',
        subLabel: 'Commercial / Shuttle',
        image: '/images/Van.png',
        webp: '/images/Van.webp',
        badgeColor: '#2744A5',
        accentBg: 'rgba(48, 85, 207, 0.108)',
        borderColor: 'rgba(44, 77, 186, 0.36)',
        description: 'Commercial cargo vans, minivans & passenger MPVs',
    },
    {
        id: 'Micro car',
        label: 'Micro Car / Hatchback',
        subLabel: 'Compact City',
        image: '/images/Micro%20car.png',
        webp: '/images/Micro%20car.webp',
        badgeColor: '#169EB6',
        accentBg: 'rgba(24, 169, 194, 0.108)',
        borderColor: 'rgba(24, 169, 194, 0.36)',
        description: 'Subcompact city hatchbacks & micro vehicles',
    },
];

/**
 * Intelligent Vehicle Type Resolver:
 * Accepts explicit vehicle_type or infers body style from make/model.
 */
export function resolveVehicleType(typeInput, make = '', model = '') {
    const rawType = String(typeInput || '').trim().toLowerCase();

    // 1. Direct or partial type matching
    if (rawType.includes('suv') || rawType.includes('crossover') || rawType.includes('4x4')) {
        return 'SUV';
    }
    if (rawType.includes('pickup') || rawType.includes('truck')) {
        return 'Pickup truck';
    }
    if (rawType.includes('sport') || rawType.includes('coupe') || rawType.includes('roadster')) {
        return 'Sports car';
    }
    if (rawType.includes('van') || rawType.includes('mpv') || rawType.includes('minivan') || rawType.includes('shuttle')) {
        return 'Van';
    }
    if (rawType.includes('micro') || rawType.includes('hatch') || rawType.includes('compact') || rawType.includes('city')) {
        return 'Micro car';
    }
    if (rawType.includes('sedan') || rawType.includes('saloon')) {
        return 'Sedan';
    }

    // 2. Intelligent inference from model & make keywords
    const combined = `${make} ${model}`.toLowerCase();

    if (/\b(f-150|f150|f-250|silverado|ram|hilux|tundra|tacoma|sierra|ranger|navara|d-max|amarok|colorado|titan|pickup|truck)\b/i.test(combined)) {
        return 'Pickup truck';
    }
    if (/\b(suv|x1|x3|x5|x6|x7|q3|q5|q7|q8|rav4|cr-v|crv|tahoe|explorer|wrangler|patrol|land cruiser|prado|cherokee|grand cherokee|gle|glc|gls|g-wagon|cayenne|macan|suburban|pilot|highlander|edge|traverse|touareg|tiguan|outback|forester)\b/i.test(combined)) {
        return 'SUV';
    }
    if (/\b(911|corvette|mustang|camaro|ferrari|lamborghini|m2|m3|m4|m5|amg gt|gt-r|gtr|supra|r8|miata|boxster|cayman|vantage|huracan|aventador|roma|portofino|chiron|veiron|taycan|panamera)\b/i.test(combined)) {
        return 'Sports car';
    }
    if (/\b(van|minivan|transit|sienna|odyssey|caravan|hiace|sprinter|metris|pacifica|carnival|vito|alphard|v-class|tourneo)\b/i.test(combined)) {
        return 'Van';
    }
    if (/\b(micro|microcar|smart\s*fortwo|mini\s*cooper|cooper|yaris|fiat\s*500|micra|i10|spark|picanto|beetle|twingo|fortwo|aygo|polo|swift|hatchback)\b/i.test(combined)) {
        return 'Micro car';
    }

    return 'Sedan';
}

/**
 * Returns full visual metadata (image URLs, badge color, labels) for any vehicle.
 */
export function getVehicleVisual(typeInput, make = '', model = '') {
    const resolvedId = resolveVehicleType(typeInput, make, model);
    const found = VEHICLE_TYPES.find((v) => v.id.toLowerCase() === resolvedId.toLowerCase());
    return found || VEHICLE_TYPES[0];
}

export default VEHICLE_TYPES;
