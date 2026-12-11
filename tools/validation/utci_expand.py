import ast, inspect, sys, re
import sympy as sp
import importlib.util, pythermalcomfort
import os
class m: __file__=os.path.join(os.path.dirname(pythermalcomfort.__file__),'models','utci.py')
# find the function def in the module source instead (decorators wrap it)
mod = ast.parse(open(m.__file__).read())
fn = [n for n in mod.body if isinstance(n, ast.FunctionDef) and n.name == '_utci_optimized'][0]
ret = [n for n in fn.body if isinstance(n, ast.Return)][0].value
terms = []
def flat(n):
    if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Add):
        flat(n.left); flat(n.right)
    else: terms.append(n)
flat(ret)
tdb, v, d, pa = sp.symbols('tdb v delta_t_tr pa')
env = {'tdb': tdb, 'v': v, 'delta_t_tr': d, 'pa': pa}
class R(ast.NodeTransformer):
    def visit_Constant(self, n):
        if isinstance(n.value,(int,float)) and not isinstance(n.value,bool):
            return ast.Call(ast.Name('Rat',ast.Load()),[ast.Constant(repr(n.value))],[])
        return n
env['Rat']=lambda x: sp.Rational(x)
def ev(n):
    n = ast.fix_missing_locations(R().visit(n))
    return eval(compile(ast.Expression(n), '<t>', 'eval'), {}, env)
first = ev(terms[0]); assert first == tdb, first
rows = []
for t in terms[1:]:
    # use the literal float text: sympy Float of python float is exact double
    e = sp.expand(ev(t))
    mon = sp.Poly(e, tdb, v, d, pa)
    assert len(mon.terms()) == 1, e
    (pw, c), = mon.terms()
    rows.append((float(c), *[int(p) for p in pw]))
assert len(rows) == 210, len(rows)
out = []
for r in rows:
    out.append("  [%s, %d, %d, %d, %d]," % (repr(r[0]), *r[1:]))
open('utci_table.txt','w').write("\n".join(out)+"\n")
print(len(rows), "terms; first", rows[0], "last", rows[-1])
