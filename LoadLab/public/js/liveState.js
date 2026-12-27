// Keeps an active test separate from the selected page and completed reports.
export class LiveState {
  constructor(){this.id=null;this.type=null;this.status='idle';this.config=null;this.metrics=null;this.results=[];}
  get active(){return ['starting','running','stopping'].includes(this.status);}
  get canStart(){return !this.active;}
  get canStop(){return this.status==='running'&&!!this.id;}
  start(type){if(this.active)return false;this.id=null;this.type=type;this.status='starting';this.config=null;this.metrics=null;this.results=[];return true;}
  attach(test){if(!test?._id||!['benchmark','controlled'].includes(test.type))return false;if(this.id&&this.id!==test._id&&this.active)return false;if(this.id===test._id&&!this.active&&test.status==='running')return false;const same=this.id===test._id;this.id=test._id;this.type=test.type;this.config=test.config||(same?this.config:null);this.status=test.status||'running';return true;}
  update(id,type,metrics,results){if(!id||id!==this.id||!this.active||(type&&type!==this.type))return false;this.status=this.status==='stopping'?'stopping':'running';this.metrics=metrics;this.results=Array.isArray(results)?results:[];return true;}
  finish(id,status){if(!id||id!==this.id||!this.active)return false;this.status=status;return true;}
  failedStart(){if(this.status==='starting'){this.status='failed';this.metrics=null;this.results=[];}}
  visible(view){return !!this.type&&view===this.type&&this.status!=='idle';}
}
