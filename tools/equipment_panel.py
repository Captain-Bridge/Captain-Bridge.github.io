"""计算装备检视页中的静态面板。只解释当前布局实际使用的表达式。"""
import math
import struct
from functools import lru_cache


def uint(data, pos):
    return struct.unpack_from('<I', data, pos)[0]


def ushort(data, pos):
    return struct.unpack_from('<H', data, pos)[0]


def number(data, pos):
    return struct.unpack_from('<f', data, pos)[0]


def float32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


def rows(data, pos, stride):
    first = pos + 8 + uint(data, pos + 8) + 16
    return range(first, first + uint(data, pos) * stride, stride)


def rgb(data, pos):
    def channel(value):
        return round(255 * (12.92 * value if value <= .0031308 else 1.055 * value ** (1 / 2.4) - .055))
    return '#' + ''.join(f'{channel(value):02x}' for value in struct.unpack_from('<3f', data, pos))


def expression(code, constants, inputs):
    stack = []
    pos = 0
    while pos < len(code):
        op = code[pos]
        pos += 1
        if op == 0x4A:
            stack.append(inputs[code[pos]])
            pos += 1
        elif op == 0x42:
            stack.append(constants[ushort(code, pos)])
            pos += 2
        elif op in (1, 3, 4):
            b, a = stack.pop(), stack.pop()
            stack.append(float32(a + b if op == 1 else a * b if op == 3 else a / b))
        elif op == 0x4C and code[pos:] == b'\0' and len(stack) == 1:
            return stack[0]
        else:
            raise ValueError(f'未识别的面板公式 {code.hex()}')
    raise ValueError('面板公式缺少返回值')


class Panel:
    def __init__(self, dump):
        self.dump = dump
        self.groups = dump.read('80A8413A')
        self.display = dump.read('80A84137')
        # 映射表在稳定性后额外存储一个内部槽，曲线选择器跳过该槽。
        ids = dump.read('80A84258')[1026:1061]
        self.indices = ids[:7] + ids[8:]
        if self.indices[:7] != bytes([11, 18, 255, 13, 17, 66, 15]):
            raise ValueError('属性索引表发生变化')
        quality = dump.read('80A84166')
        self.ranks = {i: dump.text(quality, 52 + 48*i) for i in range(4, 10)}
        self.colors = {name: rgb(quality, 80 + 48*i) for i, name in self.ranks.items()}
        self.formats = {}

    @lru_cache(None)
    def translator(self, index):
        entity = self.dump.read(self.dump.equipment_entity(index))
        found = []
        for pos in range(192, 192 + 12 * uint(entity, 8), 12):
            try:
                data = self.dump.read(f'{uint(entity, pos):08X}')
            except FileNotFoundError:
                continue
            header = struct.pack('<IQII', 0x8080BFCD, 1, 0x80803F8A, 0)
            offset = data.find(header)
            if offset != -1:
                found.append((data, offset + len(header)))
        if len(found) != 1:
            raise ValueError(f'装备资源 {index} 找到 {len(found)} 套武器曲线')
        return found[0]

    @lru_cache(None)
    def layout(self, group):
        result = []
        data = self.display
        for section in rows(self.groups, 56 + group*24, 72):
            for ref in rows(self.groups, section + 40, 12):
                pos = 48 + uint(self.groups, ref)*112
                name = self.dump.text(data, pos + 4)
                fmt = [self.dump.text(data, pos + 20), uint(data, pos + 28)]
                # 霰弹枪火力和普通火力的小数位不同，各行保留原始格式。
                if name in self.formats and self.formats[name] != fmt[0]:
                    raise ValueError(f'同名属性单位不一致 {name}')
                self.formats[name] = fmt[0]
                inputs = [(uint(data, p), uint(data, p+4)) for p in rows(data, pos+88, 12)]
                span = rows(data, pos + 40, 1)
                constants = [number(data, p) for p in rows(data, pos + 56, 16)]
                result.append((name, fmt[1], inputs, data[span.start:span.stop], constants))
        return result

    def sample(self, data, pos, points):
        selector = uint(data, pos + 32)
        key = self.indices[selector]
        count = uint(data, pos)
        curve = rows(data, pos + 16, 16)
        maximum = number(data, pos + 48)
        x = min(max(points.get(key, 0), 0), maximum) / maximum * (len(curve) - 1)
        lower = math.floor(x)
        def read(i):
            offsets = rows(data, curve[i], 4)
            if len(offsets) != count:
                raise ValueError('曲线列数不匹配')
            return [number(data, p) for p in offsets]
        a = read(lower)
        if lower == x:
            return a
        b = read(lower + 1)
        return [float32(v + (w - v) * (x - lower)) for v, w in zip(a, b)]

    def values(self, config, points, dependencies=None):
        index = ushort(config, 128 + uint(config, 128) + 104)
        layout = self.layout(uint(config, 112 + uint(config, 112)))
        needed = {dest for _, _, inputs, _, _ in layout for dest in inputs}
        data, root = self.translator(index)
        curves = rows(data, root, 56)
        sampled = [self.sample(data, pos, points) for pos in curves]
        bound = {}
        sources = {}

        def argument(pos):
            ref, constant = uint(data, pos+16), number(data, pos+20)
            if 0x3C00 <= ref < 0x4000:
                line, column = divmod(ref - 0x3C00, 32)
                if dependencies is not None:
                    used.add(self.indices[uint(data, curves[line] + 32)])
                return sampled[line][column]
            if ref == 0 and constant < 3e38:
                return constant
            key = (uint(data, pos)+1, uint(data, pos+4))
            if dependencies is not None:
                used.update(sources.get(key, ()))
            return bound.get(key)

        # 依照表内顺序执行静态写入。高位条件修正依赖运行时状态。
        for pos in rows(data, root + 16, 96):
            dest = (uint(data, pos) + 1, uint(data, pos+4))
            op = ushort(data, pos + 16)
            if dest not in needed or op & 0x100:
                continue
            if dependencies is not None:
                used = set()
            a = argument(pos+20)
            b = argument(pos+44) if op in (1, 2, 3) else None
            if a is None or (op in (1, 2, 3) and b is None):
                bound.pop(dest, None)
                continue
            if op in (4, 7):
                value = a
            elif op == 1:
                value = a - b
            elif op == 2:
                value = a * b
            elif op == 3:
                value = a / b
            else:
                raise ValueError(f'未解析的面板写入操作 {op}')
            bound[dest] = float32(value)
            if dependencies is not None:
                sources[dest] = used

        result, missing = {}, []
        for name, decimals, inputs, code, constants in layout:
            if any(key not in bound for key in inputs):
                missing.append(name)
                continue
            value = expression(code, constants, [bound[key] for key in inputs])
            if not math.isfinite(value) or abs(value) > 1e6:
                raise ValueError(f'面板值超出范围 {name} {value}')
            result[name] = f'{value:.{decimals}f}'
            if dependencies is not None:
                dependencies[name] = set().union(*(sources[key] for key in inputs))
        return result, missing
