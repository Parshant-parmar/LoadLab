import mongoose from 'mongoose';
const schema = new mongoose.Schema({ email:{type:String,unique:true,required:true,lowercase:true,trim:true}, passwordHash:{type:String,required:true}, createdAt:{type:Date,default:Date.now} });
export default mongoose.model('User', schema);
