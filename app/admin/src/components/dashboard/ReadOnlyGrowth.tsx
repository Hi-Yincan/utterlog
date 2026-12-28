import { createContext, useContext } from 'react';
import { Renderer, createLibrary, createParser, defineComponent } from '@openuidev/react-lang';
import { z } from 'zod';
import { GrowthRank, GrowthTable, type GrowthProps } from './GrowthRows';

const Current = createContext<GrowthProps | null>(null);
const schema = z.strictObject({ dataRef:z.uuidv4(),view:z.enum(['rank','table']) });
function Report({ dataRef, view }: z.infer<typeof schema>) {
  const current = useContext(Current);
  if (!current || dataRef !== current.report.dataRef || current.report.expiresAt*1000 <= Date.now()) return null;
  return view === 'rank' ? <GrowthRank {...current}/> : <GrowthTable {...current}/>;
}
const report = defineComponent({
  name:'GrowthReport',description:'已授权的文章浏览量期间对比',props:schema,
  component:({props})=><Report {...props}/>,
});
const library=createLibrary({components:[report],root:'GrowthReport'});
const parser=createParser(library.toJSONSchema());

// No user text or numbers are interpolated. Only an in-memory selection from this live result
// is accepted. Never give a model an evaluator, a network handler, SQL or a list of mutations.
export function program(selection:unknown,currentRef:string) {
  const parsed = schema.safeParse(selection);
  if (!parsed.success || parsed.data.dataRef !== currentRef) return null;
  const {dataRef,view} = parsed.data;
  const text = `root = GrowthReport("${dataRef}", "${view}")`;
  try {
    const ast = parser.parse(text);
    if (ast.root?.typeName !== 'GrowthReport' || ast.meta.incomplete || ast.meta.errors.length ||
        ast.meta.unresolved.length || ast.meta.orphaned.length || ast.meta.statementCount !== 1 ||
        ast.mutationStatements?.length || ast.queryStatements?.length) return null;
    const checked = schema.safeParse(ast.root.props);
    return checked.success && checked.data.dataRef === currentRef && checked.data.view === view ? text : null;
  } catch { return null; }
}
export default function ReadOnlyGrowth({ selection, ...value }: GrowthProps & { selection: unknown }) {
  const ref = value.report.dataRef;
  if (!value.report.openUI || value.report.expiresAt*1000<=Date.now()) return <p role="status">请刷新后再查看。</p>;
  const response = program(selection,ref);
  if (!response) return <GrowthTable {...value}/>;
  return <Current.Provider value={value}>
    <Renderer library={library} response={response} isStreaming={false}/>
  </Current.Provider>;
}
