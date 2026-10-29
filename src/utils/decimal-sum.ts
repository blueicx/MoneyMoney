type Term={value:number;sign:1|-1};

/** Sum the decimal values actually saved as numbers without binary floating-point cancellation. */
export function decimalSum(terms:Term[]):string {
 const parts=terms.map(({value,sign})=>{
  if(!Number.isFinite(value))throw Error('账单数量或金额不可计算');
  const match=/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if(!match)throw Error('账单数量或金额不可计算');
  const [,negative,whole,fraction='',exponentText='0']=match,exponent=Number(exponentText);let scale=fraction.length-exponent;
  let units=BigInt(whole+fraction)*(negative?-1n:1n)*BigInt(sign);
  if(scale<0){units*=10n**BigInt(-scale);scale=0;}
  return {units,scale};
 });
 const scale=Math.max(0,...parts.map(part=>part.scale)),total=parts.reduce((sum,part)=>sum+part.units*10n**BigInt(scale-part.scale),0n);
 const negative=total<0n,digits=(negative?-total:total).toString().padStart(scale+1,'0');
 if(!scale)return (negative?'-':'')+digits;
 const integer=digits.slice(0,-scale),fraction=digits.slice(-scale).replace(/0+$/,'');
 return (negative?'-':'')+integer+(fraction?'.'+fraction:'');
}
