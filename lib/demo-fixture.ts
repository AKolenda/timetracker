import { defaultSettings, type AppData } from './types'

/** Fictional data for reproducible README screenshots; enabled only in fixture builds. */
export function demoFixture(): AppData {
  const now = new Date()
  const iso = now.toISOString()
  const date = (day: number) => new Date(now.getFullYear(), now.getMonth(), day, 12).toISOString().slice(0, 10)
  const today = now.getDate()
  const clients: AppData['clients'] = ['Northstar Studio', 'Harbor Labs', 'Summit Design'].map((name, i) => ({id:`demo-client-${i}`,name,email:`hello@${['northstar','harbor','summit'][i]}.example`,phone:'',address:['Level 4, 120 Collins St, Melbourne VIC 3000, Australia','500 Howard St, San Francisco, CA 94105, USA','88 Queen St, Brisbane QLD 4000, Australia'][i],color:['#6366f1','#14b8a6','#f59e0b'][i],invoiceEmail:'',invoiceScheduleWeeks:2,invoiceScheduleAnchor:null,invoiceScheduleEnabled:false,invoiceScheduleAutoSend:false,lastInvoiceSent:null,showSecondaryCurrency:i===0,gstZeroRated:true,...(i===0?{invoiceCap:500,invoiceCapCurrency:'AUD',invoiceMinLineHours:1.5}:{}),createdAt:iso}))
  const projects: AppData['projects'] = ['Customer Portal', 'Analytics Platform', 'Website Refresh'].map((name,i)=>({id:`demo-project-${i}`,clientId:clients[i].id,name,rate:[100,120,95][i],currency:'USD',status:'active',color:clients[i].color,agentFolders:i===0?['customer-portal']:[],createdAt:iso}))
  const titles = ['Improve search keyboard navigation','Refine the results preview','Resolve dashboard loading states','Review mobile account settings','Add export progress feedback','Simplify project navigation']
  const timeEntries: AppData['timeEntries'] = Array.from({length:36},(_,i)=>{
    const day=Math.max(1,today-Math.floor(i/3));const start=new Date(now.getFullYear(),now.getMonth(),day,10+(i%3),0,0); const end=new Date(+start+1800000);const project=projects[i%3];const host=i%2?'http://vm.example:8080/api/data':'http://workstation.example:8080/api/data'
    return {id:`demo-entry-${i}`,projectId:project.id,description:titles[i%titles.length],startTime:start.toISOString(),endTime:end.toISOString(),duration:1800,billable:true,date:date(day),agentTimeSources:[{start:start.toISOString(),end:end.toISOString(),durationSeconds:1800,agent:i%2?'Claude':'Codex',source:'T3 Code',model:i%2?'Claude':'gpt-5.6-terra',conversationId:`fixture-demo-chat-${i}`,canonicalConversationId:`demo-chat-${i}`,conversationTitle:titles[i%titles.length],hostUrl:host,machineLabel:i%2?'Development VM':'Workstation'}]}
  })
  // A contractor's hour, worked at the same time as one of your own entries.
  timeEntries.unshift({...timeEntries[0],id:'contractor-demo',description:'Check the portal on small phones',agentTimeSources:[]})
  // Issued, draft, and empty histories exercise the client billing detail and pagination.
  const invoices: AppData["invoices"] = Array.from({ length: 15 }, (_, i) => {
    const status = i === 0 ? "draft" : i === 1 ? "sent" : i === 2 ? "overdue" : "paid"
    const total = i === 0 ? 9000 : i === 1 ? 250 : i === 2 ? 100 : i === 3 ? 1500 : 100
    // The sent invoice carries the AUD rate locked when it was issued; the draft still uses today's.
    const line = (id: string, description: string, amount: number) => ({ id, invoiceId: `demo-invoice-${i}`, description: `Customer Portal: ${description}`, quantity: amount / 100, unitPrice: 100, amount, type: "time" as const, sourceId: null })
    const lineItems = i === 0 ? [line("demo-line-0", "Improve search keyboard navigation", total)] : i === 1 ? [line("demo-line-1", "Improve search keyboard navigation", 150), line("demo-line-1b", "Refine the results preview", 100)] : []
    // The overdue invoice has already had one payment reminder.
    const reminded = i === 2 ? { lastReminderAt: new Date(+now - 3 * 86_400_000).toISOString(), reminderCount: 1 } : {}
    const fx = i === 1 ? { fxCurrency: "AUD", fxRate: 1.4269, fxRateDate: date(Math.min(today, i + 1)), gstNumber: "123456789 RT0001", gstZeroRated: true } : {}
    return { id: `demo-invoice-${i}`, invoiceNumber: `INV-${1004 + i}`, clientId: clients[i === 14 ? 1 : 0].id, status, issueDate: date(Math.min(today, i + 1)), dueDate: date(28), subtotal: total, tax: 0, total, notes: "", lineItems, ...fx, ...reminded, createdAt: iso }
  })
  return {clients,projects,timeEntries,expenses:[{id:'demo-expense-1',projectId:projects[0].id,description:'Design assets',amount:48,category:'Software',date:date(today),notes:'',invoiced:false},{id:'demo-expense-2',projectId:projects[1].id,description:'Development hosting',amount:25,category:'Software',date:date(Math.max(1,today-2)),notes:'',invoiced:false}],invoices,settings:{...defaultSettings,businessName:'Independent Studio',businessEmail:'hello@studio.example',gstNumber:'123456789 RT0001',remittanceFirstName:'Alex',remittanceLastName:'Rivera',remittanceBankName:'Example Bank',remittanceRoutingNumber:'000000000',remittanceAccountNumber:'00001234',secondaryRemittance:{currency:'AUD',accountName:'Alex Rivera',bankName:'Example Bank Australia',routingNumber:'000-000',accountNumber:'00005678',notes:''},timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,agentTimeMaxMinutes:30,agentTimeHosts:['http://workstation.example:8080/api/data','http://vm.example:8080/api/data'],agentTimeHostLabels:{'http://workstation.example:8080/api/data':'Workstation','http://vm.example:8080/api/data':'Development VM'}},activeTimers:[{id:'demo-timer',projectId:projects[0].id,description:'Refine search and navigation',startTime:new Date(+now-17*60000-23000).toISOString(),billable:true}]}
}
