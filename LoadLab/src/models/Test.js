import mongoose from 'mongoose';
const schema = new mongoose.Schema({ userId:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true}, targetId:{type:mongoose.Schema.Types.ObjectId,ref:'Target'}, type:{type:String,default:'controlled'}, name:String, config:Object, status:{type:String,default:'created',index:true}, startedAt:Date, completedAt:Date, summary:Object, series:[Object], findings:[String], createdAt:{type:Date,default:Date.now} });
schema.index({userId:1,createdAt:-1});
export default mongoose.model('Test', schema);
