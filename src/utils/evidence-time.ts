/** Parse a complete timestamp with an explicit offset without normalizing invalid calendar dates. */
export function parseEvidenceTimestamp(value:unknown):number {
 if(typeof value!=='string')return NaN;
 const parts=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
 if(!parts)return NaN;
 const [,yearText,monthText,dayText,hourText,minuteText,secondText,,offsetHourText,offsetMinuteText]=parts;
 const year=Number(yearText),month=Number(monthText),day=Number(dayText),hour=Number(hourText),minute=Number(minuteText),second=Number(secondText);
 const leap=year%4===0&&(year%100!==0||year%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
 if(month<1||month>12||day<1||day>days[month-1]||hour>23||minute>59||second>59||Number(offsetHourText||0)>23||Number(offsetMinuteText||0)>59)return NaN;
 return Date.parse(value);
}

/** Date-only values retain unknown time and timezone even though storage uses an ISO placeholder. */
export function parseEvidenceDate(value:unknown):number {
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?parseEvidenceTimestamp(value+'T00:00:00Z'):NaN;
}
