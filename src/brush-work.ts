// Commands and resumable brush dabs share one FIFO so pointer-up, the next
// stroke and a requested save observe exactly the same order as the input.
export type BrushWork = (()=>void) | Generator<void>;

export class BrushWorkQueue {
  private jobs:{owner:object;work:BrushWork}[]=[];
  private head=0;
  get pending() { return this.head<this.jobs.length; }

  submit(owner:object,work:BrushWork) {
    if(!this.pending && typeof work==='function') work();
    else this.jobs.push({owner,work});
  }

  drain(budgetMs:number) {
    const deadline=performance.now()+budgetMs;
    while(this.pending) {
      const {work}=this.jobs[this.head];
      if(typeof work==='function') {work();this.head++;}
      else if(work.next().done) this.head++;
      if(performance.now()>=deadline) break;
    }
    if(!this.pending || this.head>256) {
      this.jobs=this.jobs.slice(this.head);
      this.head=0;
    }
  }

  discard(owner:object) {
    this.jobs=this.jobs.slice(this.head).filter(job=>job.owner!==owner);
    this.head=0;
  }
  clear() {this.jobs=[];this.head=0;}
}
