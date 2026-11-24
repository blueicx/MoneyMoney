import {createHash} from 'node:crypto';

export const CUSTOM_INDICATOR_ENGINE='saved-bars-formula:v1';
export type IndicatorUnit='price'|'volume'|'scalar';
type PriceField='open'|'high'|'low'|'close';
type Field=PriceField|'volume';
type Binary='+'|'-'|'*'|'/';
type WindowOp='lag'|'sma'|'returns';
type Node={unit:IndicatorUnit;depth:number}&(
  {kind:'literal';value:number}|{kind:'field';name:Field}|{kind:'negate';input:Node}|
  {kind:'binary';op:Binary;left:Node;right:Node}|{kind:'window';op:WindowOp;input:Node;period:number}
);
type Token={kind:'number'|'word'|'symbol';text:string};
type Cell={value:number;reason:null}|{value:null;reason:'input_missing'|'window_incomplete'|'zero_denominator'|'numeric_limit'};
export type IndicatorBar={time:string;open?:number|null;high?:number|null;low?:number|null;close?:number|null;volume?:number|null};
const fieldNames:Field[]=['open','high','low','close','volume'];
const windows:WindowOp[]=['lag','sma','returns'];
const maxMagnitude=1e15,maxRows=5000,maxNodes=64,maxDepth=16,maxOperations=250_000,maxPeriod=240;
const digest=(content:unknown)=>createHash('sha256').update(JSON.stringify(content)).digest('hex');
const invalid=()=>Error('算式语法无效：只允许行情字段、四则运算和已登记的窗口函数');
const budget=()=>Error('算式或样本超出计算预算');
const missing=(reason:NonNullable<Cell['reason']>):Cell=>({value:null,reason});
const cell=(value:number):Cell=>Number.isFinite(value)&&Math.abs(value)<=maxMagnitude?{value:Object.is(value,-0)?0:value,reason:null}:missing('numeric_limit');

function tokens(source:string){
  const result:Token[]=[],match=/(\s+)|((?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)|([a-z][a-z0-9]*)|([+*/(),-])/y;
  let pos=0;
  while(pos<source.length){
    match.lastIndex=pos;
    const m=match.exec(source);
    if(!m)throw invalid();
    pos=match.lastIndex;
    if(!m[1])result.push({kind:m[2]?'number':m[3]?'word':'symbol',text:m[0]});
    if(result.length>200)throw budget();
  }
  return result;
}
function unitFor(op:Binary,left:IndicatorUnit,right:IndicatorUnit):IndicatorUnit {
  if(op==='+'||op==='-'){
    if(left!==right)throw Error('加减两侧的单位不一致');
    return left;
  }
  if(op==='*'){
    if(left!=='scalar'&&right!=='scalar')throw Error('只允许无量纲数与其他单位相乘');
    return left==='scalar'?right:left;
  }
  if(right==='scalar')return left;
  if(left===right)return 'scalar';
  throw Error('除法的单位不兼容');
}
function parse(formula:unknown){
  if(typeof formula!=='string'||!formula.trim()||formula.length>400)throw invalid();
  const source=formula.trim(), list=tokens(source);
  let cursor=0,count=0;
  const at=()=>list[cursor];
  const consume=(text:string)=>{if(at()?.text!==text)throw invalid();cursor++;};
  const keep=(node:Node)=>{
    if(++count>maxNodes||node.depth>maxDepth)throw budget();
    return node;
  };
  const primary=(level:number):Node=>{
    if(level>maxDepth)throw budget();
    const token=at();
    if(!token)throw invalid();
    if(token.kind==='number'){
      cursor++;
      const value=Number(token.text);
      if(!Number.isFinite(value)||value>maxMagnitude)throw Error('数值超出运算范围');
      return keep({kind:'literal',value,unit:'scalar',depth:1});
    }
    if(token.text==='('){cursor++;const inner=expression(0,level+1);consume(')');return inner;}
    if(token.text==='-'){
      cursor++;
      const input=primary(level+1);
      return keep({kind:'negate',input,unit:input.unit,depth:input.depth+1});
    }
    if(token.kind!=='word')throw invalid();
    cursor++;
    if(fieldNames.includes(token.text as Field)){
      const name=token.text as Field;
      return keep({kind:'field',name,unit:name==='volume'?'volume':'price',depth:1});
    }
    if(!windows.includes(token.text as WindowOp))throw invalid();
    const op=token.text as WindowOp;
    consume('(');const input=expression(0,level+1);consume(',');
    const span=at();
    if(span?.kind!=='number'||!/^\d{1,3}$/.test(span.text)||Number(span.text)<1||Number(span.text)>maxPeriod)throw Error('窗口必须是 1–240 的整数，不能引用未来');
    const period=Number(span.text);
    cursor++;consume(')');
    return keep({kind:'window',op,input,period,unit:op==='returns'?'scalar':input.unit,depth:input.depth+1});
  };
  const precedence:Record<Binary,number>={'+':1,'-':1,'*':2,'/':2};
  function expression(min:number,level:number):Node{
    let left=primary(level);
    for(;;){
      const op=at()?.text as Binary|undefined;
      if(!op||!Object.prototype.hasOwnProperty.call(precedence,op)||precedence[op]<min)return left;
      cursor++;
      const right=expression(precedence[op]+1,level+1);
      left=keep({kind:'binary',op,left,right,unit:unitFor(op,left.unit,right.unit),depth:1+Math.max(left.depth,right.depth)});
    }
  }
  const ast=expression(0,0);
  if(cursor!==list.length)throw invalid();
  return {ast,count,source,unit:ast.unit,formulaHash:digest({engine:CUSTOM_INDICATOR_ENGINE,ast})};
}
export function compileCustomIndicator(formula:unknown){
  const {count,source,unit,formulaHash}=parse(formula);
  return {engine:CUSTOM_INDICATOR_ENGINE,source,unit,formulaHash,nodeCount:count};
}
export function evaluateCustomIndicator(formula:unknown,bars:IndicatorBar[]){
  const {ast,count,source,unit,formulaHash}=parse(formula);
  if(!Array.isArray(bars)||!bars.length||bars.length>maxRows||bars.length*count*2>maxOperations)throw budget();
  let previous=-Infinity;
  const times=bars.map(row=>{
    const at=typeof row?.time==='string'?Date.parse(row.time):NaN;
    if(!Number.isFinite(at)||at<=previous)throw Error('已保存时间必须有效且严格递增');
    previous=at;return new Date(at).toISOString();
  });
  const evaluate=(node:Node):Cell[]=>{
    if(node.kind==='literal')return bars.map(()=>cell(node.value));
    if(node.kind==='field')return bars.map(row=>{
      const value=row[node.name];
      return typeof value==='number'&&Number.isFinite(value)?cell(value):missing('input_missing');
    });
    if(node.kind==='negate')return evaluate(node.input).map(v=>v.value===null?v:cell(-v.value));
    if(node.kind==='binary'){
      const left=evaluate(node.left),right=evaluate(node.right);
      return left.map((l,i)=>{
        const r=right[i];
        if(l.value===null)return l;
        if(r.value===null)return r;
        const a=l.value,b=r.value;
        switch(node.op){
          case '+':return cell(a+b);
          case '-':return cell(a-b);
          case '*':return cell(a*b);
          case '/':return b===0?missing('zero_denominator'):cell(a/b);
        }
      });
    }
    const values=evaluate(node.input), n=node.period;
    if(node.op==='sma'){
      let sum=0,unknown=0;
      return values.map((item,index)=>{
        if(item.value===null)unknown++;else sum+=item.value;
        if(index>=n){
          const old=values[index-n];
          if(old.value===null)unknown--;else sum-=old.value;
        }
        if(index+1<n)return missing('window_incomplete');
        return unknown?missing('input_missing'):cell(sum/n);
      });
    }
    return values.map((now,index)=>{
      if(index<n)return missing('window_incomplete');
      const before=values[index-n];
      if(node.op==='lag')return before;
      if(now.value===null)return now;
      if(before.value===null)return before;
      return before.value===0?missing('zero_denominator'):cell(now.value/before.value-1);
    });
  };
  const values=evaluate(ast).map((row,index)=>({time:times[index],...row}));
  const unknown=values.filter(row=>row.value===null).length;
  return {engine:CUSTOM_INDICATOR_ENGINE,formulaHash,source,unit,operationBudget:bars.length*count*2,values,
    coverage:{savedRows:values.length,computed:values.length-unknown,unknown}};
}
