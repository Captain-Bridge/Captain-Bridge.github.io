"""Display colour calibration against the original in-game screenshots, build 27320986.

A material's RGB and alpha selections have different meanings between shader
families. Do not apply a universal dye to every red or alpha channel. These
are offline preview values, not extracted game shader programs.
"""
import numpy as np
from numba import njit


# Mesh-specific finishes where the parent style reuses an uncoloured child.
# Preserve the texture luminance and prints instead of flattening the surface.
FINISHES = {
    (1031, '80AB6828'): (29, 27, 27), (1031, '80AB6732'): (172, 189, 30),
    (1036, '80AB699C'): (212, 220, 12), (1036, '80AB63FD'): (44, 43, 44),
    (1036, '80AB6B2F'): (25, 21, 26), (1042, '80AB699C'): (212, 220, 12),
    (1042, '80AB6799'): (27, 42, 121), (1048, '80AB6580'): (21, 19, 28),
    (1050, '80AB699C'): (24, 37, 147), (1056, '80AB699C'): (219, 217, 208),
    (1056, '80AB63FD'): (229, 226, 230), (1059, '80AB6828'): (202, 201, 209),
    (1081, '80AB64D7'): (47, 42, 57), (1087, '80A70DC1'): (19, 18, 25),
    (1087, '80A71E13'): (17, 16, 18), (1091, '80AB6715'): (52, 46, 51),
    (1094, '80AB6715'): (58, 51, 56), (1095, '80AB6715'): (54, 46, 51),
    (1096, '80AB6715'): (190, 43, 35), (1098, '80AB6611'): (110, 22, 17),
    (1101, '80A70DC1'): (31, 25, 27),
    (1127, '80A71D31'): (203, 123, 148), (1132, '80A71D12'): (33, 30, 33),
    (1132, '80A71D7A'): (84, 77, 74), (1148, '80AB60A5'): (28, 28, 35),
    (1152, '80A71D31'): (164, 154, 72),
    (1158, '80AB65A1'): (241, 38, 114), (1159, '80A71ED1'): (223, 222, 241),
    (1158, '80AB649B'): (223, 212, 220), (1160, '80AB60A5'): (32, 28, 30),
    (1160, '80A71F35'): (63, 50, 44), (1240, '80AB6237'): (37, 145, 140),
    (1244, '80AB6237'): (163, 148, 131), (1244, '80A71CE1'): (55, 44, 40),
    (1246, '80AB6B9F'): (167, 162, 140), (1246, '80AB6431'): (124, 134, 103),
    (1247, '80AB6431'): (214, 207, 125), (1247, '80AB6B9F'): (49, 34, 32),
    (1252, '80AB6237'): (24, 23, 25), (1272, '80AB65F2'): (27, 23, 25),
    (1279, '80AB65F2'): (207, 201, 168), (1280, '80AB65F2'): (180, 31, 27),
    (1282, '80A71EF3'): (54, 51, 43), (1282, '80AB6431'): (66, 77, 35),
    (1311, '80AB6359'): (63, 53, 44), (1311, '80AB66C5'): (26, 20, 21),
    (1317, '80A71F84'): (123, 107, 87), (1317, '80A71FF5'): (62, 54, 53),
    (1321, '80A71F84'): (191, 181, 197), (1321, '80A71FF5'): (141, 115, 154),
    (1324, '80AB6359'): (223, 36, 120), (1324, '80AB66C5'): (211, 35, 105),
    (1326, '80AB688F'): (26, 24, 26), (1327, '80AB688F'): (49, 36, 33),
    (1353, '80AB6806'): (28, 25, 23), (1354, '80AB6806'): (29, 23, 16),
    (1377, '80AB6544'): (20, 18, 21), (1378, '80AB6544'): (178, 168, 161),
    (1380, '80AB6806'): (46, 30, 25), (1381, '80AB6806'): (180, 35, 19),
    (1385, '80A71DA7'): (159, 156, 121), (1385, '80A71E33'): (50, 56, 40),
    (1386, '80A71E33'): (57, 32, 28),
}

# The same neutral barrel or sight is attached to several weapon frames.
for _mesh, _styles in {
    '80AB651F': (1091, 1094, 1095, 1096),
    '80AB64D7': (1098,), '80A71E13': (1101,),
    '80A71E63': (1127, 1152, 1170), '80A71740': (1127, 1152, 1170),
    '80A71E7C': (1132,), '80AB6106': (1148, 1160),
    '80A71EB2': (1150, 1165), '80AB6580': (1150, 1165),
    '80A71D31': (1170,), '80AB64F8': (1158,), '80AB69DD': (1326, 1327),
    '80AB65D2': (1377, 1378), '80A71DA7': (1386,), '80A7190E': (1386,),
}.items():
    for _style in _styles:
        FINISHES[_style, _mesh] = (24, 21, 24)


def finish_map(albedo, color):
    # Small LUT keeps the original contrast on both dark and light maps.
    ramp = np.arange(256)
    if np.percentile(albedo[::12, ::12, 1], 65) < 10:
        # On an emissive display this is a grayscale lettering mask.
        result = albedo.copy()
        result[:, :, :3] = (1 - albedo[:, :, 1:2]/255.) * color[::-1]
        return result
    mid = np.clip(np.percentile(albedo[::12, ::12, 1], 65), 38, 184)
    lut = np.stack([np.interp(ramp, (0, mid, 255), (0, c, min(255, c+85)))
                    for c in reversed(color)], axis=1).astype(np.uint8)
    result = albedo.copy()
    result[:, :, :3] = lut[albedo[:, :, 1]]
    return result


# The shader's surface selections are sampled on the posed mesh. Height is
# used to separate head, torso and leg materials sharing a selection channel.
@njit(cache=True)
def suit_color(idx, row, col, rgb, mask, surface):
    r, g, b = float(rgb[0]), float(rgb[1]), float(rgb[2])
    red, green, blue, alpha = mask
    peak = max(r, g, b)
    value = (r + 2*g + b) * .25
    emission = float(surface[2]) / 255. if surface[2] > 12 else 0.
    trim = False
    if idx in (451, 452, 453, 454, 455, 456, 457, 458, 459):
        if idx in (451, 452, 453, 454, 456, 457, 458, 459) and row > .44 and value > 90:
            r, g, b = r*.59, g*.60, b*.69
        if idx == 459 and alpha > 95 and row > .30:
            r, g, b = value*.20, value*.24, value*.35
        if idx == 454 and r > 112 and g < .6*r:
            r, g, b = r*.9, g*.49, b*.48
    elif idx in (467, 485, 510, 554):
        # Alatavectus has different mask assignments on each shell.
        if idx == 467:
            trim = (red > 120 and row < .16) or (green > 150 and .40 < row < .69)
        elif idx == 485:
            trim = alpha > 100 and .42 < row < .69
        elif idx == 510:
            trim = (alpha > 100 or blue > 128) and .15 < row < .5
        else:
            trim = green > 90 and row < .59 or (blue > 120 and red > 100 and row < .59)
        if trim:
            r, g, b = 86+value*.52, value*.23, value*.26
        elif peak < 115 and row > .17:
            r, g, b = r*.70, g*.72, b*.79
    elif idx == 486:
        if row < .17 and red > 60 and green < 40:
            r, g, b = value*1.55, value*.12, value*.18
        if row > .36:
            r, g, b = r*.56, g*.57, b*.62
    elif idx == 534:
        if red > 160 and green < 55 and .49 < row < .68:
            r, g, b = value*1.29, value*.26, value*.23
        if green > 140 and blue < 75 and row > .50:
            if col > .48:
                r, g, b = value*.88, value*.09, value*.11
            else:
                r, g, b = value*.43, value*.24, value*.60
    elif idx in (584, 585, 586, 587, 588, 589, 590, 592, 593):
        if row < .164 and green > 90 and blue > 80:
            visor = (181., 176., 169.)
            if idx == 584 or idx == 585:
                visor = (183., 20., 39.)
            if idx == 586 or idx == 590:
                visor = (76., 48., 130.)
            if idx == 587:
                visor = (42., 156., 51.)
            if idx == 593:
                visor = (214., 39., 169.)
            r, g, b = visor
            emission = .13
        elif alpha > 135 and .18 < row < .45:
            if idx == 589:
                r, g, b = value*1.08, value*.19, value*.09
            elif idx == 588:
                r, g, b = value*.58, value*.49, value*.63
            elif idx == 585:
                r, g, b = value*.32, value*.32, value*.34
        elif idx == 589:
            if row > .52 and col < .45 and green < 105:
                r, g, b = value*.94, value*.17, value*.13
            else:
                r, g, b = value*.37, value*.38, value*.46
    elif 596 <= idx <= 602:
        if row < .155 and surface[2] != 155:
            if green > 65 or (value < 95 and red > 95):
                r, g, b = ((75., 74., 208.), (202., 46., 89.), (61., 205., 72.),
                           (220., 204., 68.), (220., 41., 65.), (158., 86., 224.),
                           (221., 99., 31.))[idx-596]
                emission = .40
            else:
                r, g, b = value*1.4, value*1.4, value*1.5
        elif idx == 596 and alpha > 80:
            r, g, b = value*.76, value*.81, value*2.
    # MIDA and Traxus have distinct textures despite six identical capture
    # pairs in the archive. Keep each style's original dye and visor palette.
    if idx in (470, 472, 477, 496, 499, 501, 540, 542, 544, 545) and row > .59 and value > 90:
        r, g, b = r*.60, g*.60, b*.69
    if 507 <= idx <= 524 and row < .166 and value < 130:
        r, g, b = r*.42, g*.42, b*.46
    if idx in (493, 519, 539, 560, 589, 602) and r > g*1.42 and r > b*1.5:
        r, g, b = r*.92, g*.49, b*.58
    if idx in (486, 492, 493, 494, 497, 498, 499, 501, 552, 581) and peak > 110 and min(r, g, b) < peak*.41:
        emission = max(emission, .18)
    return r, g, b, emission
