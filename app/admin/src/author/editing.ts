import { editorOffset, sourceOffset } from '../../../shared/review-selection';
import type { Position } from './drafts';

export type Format='bold'|'heading'|'quote'|'link'|'code';
export type TextStep={content:string;position:Position};
export function formatText({content,position}:TextStep,kind:Format):TextStep {
  let start=sourceOffset(content,position.start);
  const end=sourceOffset(content,position.end);
  const block=kind==='heading' || kind==='quote';
  if(block && start>0) start=content.lastIndexOf('\n',start-1)+1;
  const text=content.slice(start,end);
  const prefix=kind==='bold'?'**':kind==='heading'?'## ':kind==='quote'?'> ':kind==='link'?'[':'`';
  const suffix=kind==='link'?'](https://)':block?'':prefix;
  const replacement=kind==='quote'?text.replace(/\n/g,'\n> '):text;
  const after=content.slice(0,start)+prefix+replacement+suffix+content.slice(end);
  const a=start+prefix.length+(kind==='link' && text?text.length+2:0);
  const b=kind==='link' && text?a+8:a+replacement.length;
  return {content:after,position:{...position,start:editorOffset(after,a),end:editorOffset(after,b)}};
}

// Coalesce a burst of keystrokes into a single undo step, but always stop at formatting
// actions, selected text replacements and the start of a new IME composition.
export class EditHistory {
  private steps:TextStep[]=[];
  private time=0;
  private units=0;
  record(step:TextStep,cut=false,now=Date.now()){
    const {content,position}=step;
    if(cut || !this.steps.length || !this.time || now-this.time>750 || position.start!==position.end){
      this.steps.push(step);
      this.units+=content.length;
      while(this.steps.length>40 || (this.units>2_000_000 && this.steps.length>1))
        this.units-=this.steps.shift()!.content.length;
    }
    this.time=cut?0:now;
  }
  get available(){return this.steps.length>0;}
  pop(){
    this.time=0;
    const step=this.steps.pop();
    if(step)this.units-=step.content.length;
    return step;
  }
}

export function changedLines(mine:string,theirs:string){
  if(mine===theirs)return null;
  const a=mine.split(/\r\n?|\n/),b=theirs.split(/\r\n?|\n/);
  let line=0;
  while(line<a.length && line<b.length && a[line]===b[line])line++;
  if(line===a.length && line===b.length)return null;
  const local=a[line],remote=b[line];
  let column=0;
  if(local && remote)while(column<local.length && column<remote.length && local[column]===remote[column])column++;
  function clip(value:string|undefined){
    if(value===undefined)return '已到文末';
    if(!value.trim())return '空行';
    const start=Math.max(column-35,0);
    const end=column+65;
    return (start?'…':'')+value.slice(start,end)+(end<value.length?'…':'');
  }
  return {line:line+1,mine:clip(local),theirs:clip(remote)};
}
