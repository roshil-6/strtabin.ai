import { messageHtml } from '../../lib/chatWriting';
import { readWritingBlocks } from '../../lib/writingBranches';
import { readSplit } from '../../lib/writingSplit';
import '../WritingSection.css';

function Blocks({ value }: { value: string }) {
    return <>{readWritingBlocks(value).map((block, index) => 'text' in block
        ? block.text.trim() ? <div key={index} className="rich-editor" dangerouslySetInnerHTML={{ __html: messageHtml(block.text.replace(/^\n+|\n+$/g, '')) }} /> : null
        : <ul key={index} className="writing-preview-branch">{block.nodes.map((node, at) => <li key={at} className={at === 0 ? 'is-topic' : ''} style={{ marginLeft: node.depth * 18 }}>{node.label}</li>)}</ul>)}</>;
}

/** A message made with the writing tools, shown as it was written. */
export default function RichMessage({ value }: { value: string }) {
    const { main, split } = readSplit(value);
    return <div className="chat-rich"><Blocks value={main} />{split && <div className="chat-columns">
        <section><h4>{split.headingA}</h4><Blocks value={split.contentA} /></section>
        <section><h4>{split.headingB}</h4><Blocks value={split.contentB} /></section>
    </div>}</div>;
}
